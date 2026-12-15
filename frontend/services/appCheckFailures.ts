import AsyncStorage from '@react-native-async-storage/async-storage';

import { boundUsageUid, track } from '@/services/usageEvents';

// Must not import firebaseService (directly or through another module): firebaseService
// imports appCheck, which imports this file, and usageEvents already keeps it out of its graph.

export type AppCheckStage =
  | 'challenge'
  | 'attest'
  | 'assert'
  | 'exchange'
  | 'debug'
  | 'timeout'
  | 'unsupported';
export type AppCheckFailureClass = 'network' | 'rejection';

export interface AppCheckFailure {
  stage: AppCheckStage;
  code: string;
  class: AppCheckFailureClass;
  failedAt: number;
}

/** Device-level (not uid-namespaced): failures happen before sign-in and must outlive account wipes. */
const FAILURES_KEY = 'appcheck:failures';
const MAX_STORED = 20;

/** Serializes every read/write of the store so a record during a deliver is not lost. */
let chain: Promise<void> = Promise.resolve();

function onChain(fn: () => Promise<void>): Promise<void> {
  const next = chain.then(async () => {
    try {
      await fn();
    } catch {
      // Storage failure: drop; a failure log must never break the app.
    }
  });
  chain = next;
  return next;
}

function isFailure(v: unknown): v is AppCheckFailure {
  const f = v as AppCheckFailure | null;
  return (
    typeof f === 'object' &&
    f !== null &&
    typeof f.stage === 'string' &&
    typeof f.code === 'string' &&
    typeof f.class === 'string' &&
    typeof f.failedAt === 'number'
  );
}

function parse(raw: string | null): AppCheckFailure[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isFailure) : [];
  } catch {
    return [];
  }
}

/** Tracks now when a uid is bound, else keeps it (newest 20) for the next bound account. Never throws or awaits. */
export function recordAppCheckFailure(f: AppCheckFailure): void {
  try {
    if (boundUsageUid() !== null) {
      track('appcheck_token_failed', f);
      return;
    }
    void onChain(async () => {
      const list = parse(await AsyncStorage.getItem(FAILURES_KEY));
      list.push(f);
      await AsyncStorage.setItem(FAILURES_KEY, JSON.stringify(list.slice(-MAX_STORED)));
    });
  } catch {
    // Never throws.
  }
}

/** With a uid bound, tracks every stored failure and clears the store; otherwise keeps it. Never rejects. */
export function deliverAppCheckFailures(): Promise<void> {
  try {
    return onChain(async () => {
      if (boundUsageUid() === null) return;
      const list = parse(await AsyncStorage.getItem(FAILURES_KEY));
      for (const f of list) track('appcheck_token_failed', f);
      await AsyncStorage.removeItem(FAILURES_KEY);
    });
  } catch {
    return Promise.resolve();
  }
}
