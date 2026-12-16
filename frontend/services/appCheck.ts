// Firebase App Check for the Firebase JS SDK without the Firebase native SDK.
// iOS: Apple App Attest through the local `modules/app-attest` module, swapped for an App Check
// token over Firebase's REST API. Dev builds: a registered debug token swapped the same way.
// The JS SDK gets the token through CustomProvider and attaches it to Firestore, Functions and
// Auth requests.
//
// Must not import firebaseService: firebaseService imports this file.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FirebaseApp } from 'firebase/app';
import { type AppCheck, CustomProvider, getToken, initializeAppCheck } from 'firebase/app-check';
import { Platform } from 'react-native';

import { AppAttest, type AppAttestNative } from '@/modules/app-attest';
import {
  type AppCheckFailure,
  type AppCheckFailureClass,
  type AppCheckStage,
  recordAppCheckFailure,
} from '@/services/appCheckFailures';

const TAG = '[appcheck]';
const API = 'https://firebaseappcheck.googleapis.com/v1/projects/cashcage-app/apps';
// Firebase app IDs are public identifiers (they ship in GoogleService-Info.plist).
const IOS_APP_ID = '1:174064701058:ios:213ef8a19540f24b112e9b';
const ANDROID_APP_ID = '1:174064701058:android:90dba995388ff1ab112e9b';
const BUNDLE_ID = 'com.heagenb03.CashCage';
const KEY_ID = 'appcheck:attestKeyId';
const ARTIFACT = 'appcheck:attestArtifact';

const DEADLINE_MS = 10_000;
const COOLDOWN_BASE_MS = 60_000;
const COOLDOWN_MAX_MS = 600_000;

export interface TokenResult {
  token: string;
  expireTimeMillis: number;
}

export interface TokenSourceDeps {
  mode: 'appattest' | 'debug';
  platform: 'ios' | 'android';
  attest: AppAttestNative | null;
  storage: Pick<typeof AsyncStorage, 'getItem' | 'setItem' | 'removeItem'>;
  fetch: typeof fetch;
  now: () => number;
  debugToken?: string;
  record: (f: AppCheckFailure) => void;
  deadlineMs?: number;
}

/** A failure already classified: which step, which code, and whether it was transient. */
class StageError extends Error {
  constructor(
    readonly stage: AppCheckStage,
    readonly code: string,
    readonly failureClass: AppCheckFailureClass,
  ) {
    super(`App Check ${stage} failed: ${code}`);
  }
}

// --- base64 <-> bytes (Hermes has atob/btoa) ---------------------------------------------------
function b64ToBytes(b64: string): Uint8Array {
  const std = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(std + '='.repeat((4 - (std.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Decode both, concatenate the bytes, re-encode as standard padded base64 (Swift decodes strictly). */
function concatB64(a: string, b: string): string {
  const x = b64ToBytes(a);
  const y = b64ToBytes(b);
  const out = new Uint8Array(x.length + y.length);
  out.set(x, 0);
  out.set(y, x.length);
  let bin = '';
  for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
  return btoa(bin);
}

function isNetworkStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Classify a native-module error (App Attest steps). */
function nativeError(stage: AppCheckStage, e: unknown): StageError {
  if (e instanceof StageError) return e;
  const code = (e as { code?: unknown } | null)?.code;
  const c = typeof code === 'string' && code ? code : 'native_error';
  return new StageError(
    stage,
    c,
    c === 'ERR_APP_ATTEST_SERVER_UNAVAILABLE' ? 'network' : 'rejection',
  );
}

export function createAppCheckTokenSource(deps: TokenSourceDeps): () => Promise<TokenResult> {
  const { mode, platform, attest, storage, now, record } = deps;
  const deadlineMs = deps.deadlineMs ?? DEADLINE_MS;
  const appId = platform === 'ios' ? IOS_APP_ID : ANDROID_APP_ID;

  let cooldownUntil = 0;
  let consecutiveFailures = 0;
  let unsupportedRecorded = false;
  let inflight: Promise<TokenResult> | null = null;

  async function post(
    stage: AppCheckStage,
    method: string,
    body: object,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    let res: Awaited<ReturnType<typeof fetch>>;
    try {
      res = await deps.fetch(`${API}/${appId}:${method}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
          'X-Ios-Bundle-Identifier': BUNDLE_ID,
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      // fetch rejects (TypeError) when offline or unreachable; abort is the deadline.
      throw new StageError(stage, 'network', 'network');
    }
    if (!res.ok) {
      throw new StageError(
        stage,
        `http_${res.status}`,
        isNetworkStatus(res.status) ? 'network' : 'rejection',
      );
    }
    try {
      return JSON.parse(await res.text()) as Record<string, unknown>;
    } catch {
      throw new StageError(stage, 'bad_response', 'rejection');
    }
  }

  function toResult(t: unknown, stage: AppCheckStage): TokenResult {
    const { token, ttl } = (t ?? {}) as { token?: unknown; ttl?: unknown };
    const ttlMs = typeof ttl === 'string' ? parseFloat(ttl) * 1000 : NaN; // "3600s"
    if (typeof token !== 'string' || !token || !Number.isFinite(ttlMs)) {
      throw new StageError(stage, 'bad_response', 'rejection');
    }
    return { token, expireTimeMillis: now() + ttlMs };
  }

  async function challenge(signal: AbortSignal): Promise<string> {
    const r = await post('challenge', 'generateAppAttestChallenge', {}, signal);
    if (typeof r.challenge !== 'string' || !r.challenge) {
      throw new StageError('challenge', 'bad_response', 'rejection');
    }
    return r.challenge;
  }

  /** First run on a device: new key, attest it, store the artifact Firebase returns. */
  async function attestNew(native: AppAttestNative, signal: AbortSignal): Promise<TokenResult> {
    // Challenge first: an offline first launch must not mint an orphan key per attempt.
    const ch = await challenge(signal);
    // A run past its deadline must not create a key (zombie guard).
    if (signal.aborted) throw new StageError('timeout', 'timeout', 'network');
    let keyId: string;
    try {
      keyId = await native.generateKeyAsync();
    } catch (e) {
      throw nativeError('attest', e);
    }
    let statement: string;
    try {
      statement = await native.attestKeyAsync(keyId, ch);
    } catch (e) {
      throw nativeError('attest', e);
    }
    const r = await post(
      'exchange',
      'exchangeAppAttestAttestation',
      { attestationStatement: statement, challenge: ch, keyId },
      signal,
    );
    const result = toResult(r.appCheckToken, 'exchange');
    if (typeof r.artifact !== 'string' || !r.artifact) {
      throw new StageError('exchange', 'bad_response', 'rejection');
    }
    await storage.setItem(KEY_ID, keyId);
    await storage.setItem(ARTIFACT, r.artifact);
    console.log(TAG, 'attested new key');
    return result;
  }

  /** Later runs: sign artifact||challenge with the stored key. */
  async function assertStored(
    native: AppAttestNative,
    keyId: string,
    artifact: string,
    signal: AbortSignal,
  ): Promise<TokenResult> {
    const ch = await challenge(signal);
    let assertion: string;
    try {
      assertion = await native.generateAssertionAsync(keyId, concatB64(artifact, ch));
    } catch (e) {
      throw nativeError('assert', e);
    }
    const r = await post(
      'exchange',
      'exchangeAppAttestAssertion',
      { artifact, assertion, challenge: ch },
      signal,
    );
    return toResult(r, 'exchange');
  }

  async function appAttestToken(native: AppAttestNative, signal: AbortSignal): Promise<TokenResult> {
    const keyId = await storage.getItem(KEY_ID);
    const artifact = await storage.getItem(ARTIFACT);
    if (keyId && artifact) {
      try {
        return await assertStored(native, keyId, artifact, signal);
      } catch (e) {
        // Transient (offline, 429/5xx, Apple outage): keep the key and let the SDK retry later.
        if (e instanceof StageError && e.failureClass === 'network') throw e;
        // Only an assertion refusal (assert or exchange stage) drops the key; a challenge-stage
        // error says nothing about the key. After the deadline, keep the key too.
        const refused = e instanceof StageError && (e.stage === 'assert' || e.stage === 'exchange');
        if (!refused || signal.aborted) throw e;
        console.warn(TAG, 'assertion rejected, re-attesting');
        await storage.removeItem(KEY_ID);
        await storage.removeItem(ARTIFACT);
      }
    }
    return attestNew(native, signal);
  }

  async function debugToken(signal: AbortSignal): Promise<TokenResult> {
    if (!deps.debugToken) throw new StageError('debug', 'no_debug_token', 'rejection');
    const r = await post('debug', 'exchangeDebugToken', { debugToken: deps.debugToken }, signal);
    return toResult(r, 'debug');
  }

  async function run(signal: AbortSignal): Promise<TokenResult> {
    if (mode === 'debug') return debugToken(signal);
    return appAttestToken(attest as AppAttestNative, signal);
  }

  function fail(e: StageError): never {
    const failure: AppCheckFailure = {
      stage: e.stage,
      code: e.code,
      class: e.failureClass,
      failedAt: now(),
    };
    console.warn(TAG, 'token failed', failure.stage, failure.code, failure.class);
    record(failure);
    const cooldown = Math.min(COOLDOWN_BASE_MS * 2 ** consecutiveFailures, COOLDOWN_MAX_MS);
    consecutiveFailures += 1;
    cooldownUntil = now() + cooldown;
    throw e;
  }

  async function attempt(): Promise<TokenResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new StageError('timeout', 'timeout', 'network'));
      }, deadlineMs);
    });
    const work = run(controller.signal);
    work.catch(() => undefined); // a late rejection after the deadline must not go unhandled
    try {
      const result = await Promise.race([work, timeout]);
      consecutiveFailures = 0;
      cooldownUntil = 0;
      return result;
    } catch (e) {
      return fail(e instanceof StageError ? e : nativeError('exchange', e));
    } finally {
      clearTimeout(timer);
    }
  }

  return async () => {
    if (mode === 'appattest' && (attest === null || !attest.isSupported)) {
      const e = new StageError('unsupported', 'unsupported', 'rejection');
      if (!unsupportedRecorded) {
        unsupportedRecorded = true;
        console.warn(TAG, 'App Attest unsupported on this device');
        record({ stage: e.stage, code: e.code, class: e.failureClass, failedAt: now() });
      }
      throw e;
    }
    if (now() < cooldownUntil) {
      // Cooling down after a real failure: fail fast, no record, no longer cooldown.
      throw new Error('App Check cooling down');
    }
    if (inflight) return inflight;
    inflight = attempt().finally(() => {
      inflight = null;
    });
    return inflight;
  };
}

export function chooseProvider(env: {
  os: string;
  dev: boolean;
  providerVar?: string;
  debugToken?: string;
  attestLinked: boolean;
}): 'appattest' | 'debug' | 'none' {
  if (env.os === 'ios') {
    if (!env.dev) return 'appattest';
    if (env.providerVar === 'appattest') return 'appattest';
    return env.debugToken ? 'debug' : 'none';
  }
  if (env.os === 'android' && env.dev && env.debugToken) return 'debug';
  return 'none';
}

let appCheckInstance: AppCheck | null = null;

export function initAppCheck(app: FirebaseApp): void {
  if (process.env.JEST_WORKER_ID !== undefined) return;
  if (appCheckInstance !== null) return;
  const debugToken = process.env.EXPO_PUBLIC_APPCHECK_DEBUG_TOKEN || undefined;
  const choice = chooseProvider({
    os: Platform.OS,
    dev: __DEV__,
    providerVar: process.env.EXPO_PUBLIC_APPCHECK_PROVIDER,
    debugToken,
    attestLinked: AppAttest !== null,
  });
  if (choice === 'none') return;
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  const source = createAppCheckTokenSource({
    mode: choice,
    platform,
    attest: AppAttest,
    storage: AsyncStorage,
    fetch: (...args) => fetch(...args),
    now: () => Date.now(),
    debugToken,
    record: recordAppCheckFailure,
  });
  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new CustomProvider({ getToken: source }),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    // Already initialized (dev hot-reload): leave the existing instance in place.
  }
}

/** The SDK's current App Check token, or null when there is none, it errors, or maxWaitMs passes. */
export async function getAppCheckTokenFor(maxWaitMs: number): Promise<string | null> {
  const instance = appCheckInstance;
  if (instance === null) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), maxWaitMs);
    });
    const fetched = getToken(instance, false).then(
      (r) => r.token || null,
      () => null,
    );
    return await Promise.race([fetched, timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
