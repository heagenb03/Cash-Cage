import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  USAGE_LIMITS,
  USAGE_QUEUE_KEY_BASE,
  type BatchMeta,
  type PendingBatch,
  type UsageEvent,
  type UsageEventMap,
  type UsageEventName,
} from '@/constants/usageEvents';
// userPrefsService imports only AsyncStorage, so this adds no cycle (firebaseService and
// accountKeys stay out of this module's import graph).
import { prefKeyFor } from '@/services/userPrefsService';
import { getBatchMeta } from '@/utils/buildInfo';
import {
  capQueue,
  cutBatch,
  isRetryableSendError,
  USAGE_SEND_TIMEOUT,
} from '@/utils/usageEventBatch';

/**
 * In-app usage event logger: a plain module (no React state). `track` pushes to an
 * in-memory queue and returns; the queue is persisted to AsyncStorage (debounced) and
 * sent in batches through the sender registered at runtime (firebaseService's
 * `writeUsageEventBatch`), so this module never imports firebaseService.
 */

export type UsageSender = (uid: string, batch: PendingBatch, meta: BatchMeta) => Promise<void>;

export const USAGE_INSTALL_ID_KEY = 'cc.usageInstallId';
export const USAGE_SEQ_KEY = 'cc.usageSeq';
export const USAGE_PRE_AUTH_KEY = 'cc.usagePreAuth';

/**
 * One persisted queue. Per-uid queues use `pending` and `batches`; the device-wide
 * pre-auth queue uses `pending` only (stored as a plain event array).
 */
interface QueueState {
  readonly key: string;
  /** Null for the pre-auth queue. */
  readonly uid: string | null;
  pending: UsageEvent[];
  batches: PendingBatch[];
  /** Resolves once the stored value has been merged in (never rejects). */
  ready: Promise<void>;
  persistTimer: ReturnType<typeof setTimeout> | null;
  /** Resolves once the latest cut's seq and queue writes have landed (never rejects). */
  cutSaved: Promise<void>;
}

let sender: UsageSender | null = null;
/** Queue of the bound uid; null when no uid is bound. */
let current: QueueState | null = null;
/** Device-wide pre-auth queue, created on first use. */
let preAuth: QueueState | null = null;
let device: Promise<{ installId: string } | null> | null = null;
let seq = 0;
/** Batch ids whose send is still awaiting its result or its timeout. */
const inFlight = new Set<string>();
/** Serializes every AsyncStorage read/write per key, so writes land in call order. */
const keyChains = new Map<string, Promise<void>>();
/** Bumped by `resetUsageEventsForTests`; stale async work checks it and stops. */
let epoch = 0;
let autoFlushQueued = false;

function runOnKey(key: string, fn: () => Promise<void>): Promise<void> {
  const startEpoch = epoch;
  const prev = keyChains.get(key) ?? Promise.resolve();
  const next = prev.then(async () => {
    if (startEpoch !== epoch) return;
    try {
      await fn();
    } catch {
      // Storage failure: the in-memory queue still holds everything; the next persist retries.
    }
  });
  keyChains.set(key, next);
  return next;
}

function isEvent(v: unknown): v is UsageEvent {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as UsageEvent).n === 'string' &&
    typeof (v as UsageEvent).t === 'number'
  );
}

function isBatch(v: unknown): v is PendingBatch {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as PendingBatch).batchId === 'string' &&
    Array.isArray((v as PendingBatch).events)
  );
}

function parseStored(
  raw: string | null,
  preAuthShape: boolean,
): { pending: UsageEvent[]; batches: PendingBatch[] } {
  if (raw === null) return { pending: [], batches: [] };
  try {
    const value: unknown = JSON.parse(raw);
    if (preAuthShape) {
      return { pending: Array.isArray(value) ? value.filter(isEvent) : [], batches: [] };
    }
    const obj = (typeof value === 'object' && value !== null ? value : {}) as {
      pending?: unknown;
      batches?: unknown;
    };
    return {
      pending: Array.isArray(obj.pending) ? obj.pending.filter(isEvent) : [],
      batches: Array.isArray(obj.batches) ? obj.batches.filter(isBatch) : [],
    };
  } catch {
    return { pending: [], batches: [] };
  }
}

function applyCap(state: QueueState): void {
  const capped = capQueue(state.pending, state.batches, USAGE_LIMITS.queueCap);
  state.pending = capped.pending;
  state.batches = capped.batches;
}

/** Creates a queue and starts loading its stored value; the load is merged in, never replaces. */
function openQueue(key: string, uid: string | null): QueueState {
  const state: QueueState = {
    key,
    uid,
    pending: [],
    batches: [],
    ready: Promise.resolve(),
    persistTimer: null,
    cutSaved: Promise.resolve(),
  };
  state.ready = runOnKey(key, async () => {
    const stored = parseStored(await AsyncStorage.getItem(key), uid === null);
    // Anything tracked while the load was in flight goes after the stored events.
    state.pending = [...stored.pending, ...state.pending];
    state.batches = [...stored.batches, ...state.batches];
    applyCap(state);
  });
  return state;
}

function serialize(state: QueueState): string {
  return state.uid === null
    ? JSON.stringify(state.pending)
    : JSON.stringify({ pending: state.pending, batches: state.batches });
}

/** Writes the queue's state as it is when the write runs (after its load has merged). */
function persistQueue(state: QueueState): Promise<void> {
  if (state.persistTimer !== null) {
    clearTimeout(state.persistTimer);
    state.persistTimer = null;
  }
  return runOnKey(state.key, () => AsyncStorage.setItem(state.key, serialize(state)));
}

function schedulePersist(state: QueueState): void {
  if (state.persistTimer !== null) return;
  state.persistTimer = setTimeout(() => {
    state.persistTimer = null;
    void persistQueue(state);
  }, USAGE_LIMITS.persistDebounceMs);
}

function getPreAuthQueue(): QueueState {
  if (preAuth === null) preAuth = openQueue(USAGE_PRE_AUTH_KEY, null);
  return preAuth;
}

function makeInstallId(): string {
  return Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
}

/** Loads (or creates) the device install id and batch seq once. Null on storage failure. */
function loadDevice(): Promise<{ installId: string } | null> {
  if (device === null) {
    const startEpoch = epoch;
    device = (async () => {
      try {
        let installId = await AsyncStorage.getItem(USAGE_INSTALL_ID_KEY);
        if (!installId) {
          installId = makeInstallId();
          await AsyncStorage.setItem(USAGE_INSTALL_ID_KEY, installId);
        }
        const storedSeq = Number(await AsyncStorage.getItem(USAGE_SEQ_KEY));
        if (startEpoch === epoch) {
          seq = Math.max(seq, Number.isFinite(storedSeq) ? storedSeq : 0);
        }
        return { installId };
      } catch {
        if (startEpoch === epoch) device = null; // retry on the next flush
        return null;
      }
    })();
  }
  return device;
}

function persistSeq(): Promise<void> {
  return runOnKey(USAGE_SEQ_KEY, () => AsyncStorage.setItem(USAGE_SEQ_KEY, String(seq)));
}

function stripUndefined(
  props: Record<string, unknown> | undefined,
): UsageEvent['p'] | undefined {
  if (!props) return undefined;
  const out: NonNullable<UsageEvent['p']> = {};
  let any = false;
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    out[k] = v as string | number | boolean | null;
    any = true;
  }
  return any ? out : undefined;
}

/** Records one event. Never awaits, never throws. */
export function track<N extends UsageEventName>(
  name: N,
  ...props: UsageEventMap[N] extends undefined ? [] : [UsageEventMap[N]]
): void {
  try {
    const event: UsageEvent = { n: name, t: Date.now() };
    const p = stripUndefined(props[0] as Record<string, unknown> | undefined);
    if (p) event.p = p;

    const state = current ?? getPreAuthQueue();
    state.pending.push(event);
    applyCap(state);
    schedulePersist(state);

    if (state === current && state.pending.length >= USAGE_LIMITS.flushAt && !autoFlushQueued) {
      autoFlushQueued = true;
      void flushUsageEvents();
    }
  } catch {
    // Logging must never break the app.
  }
}

type SendOutcome = 'delivered' | 'retry' | 'dropped';

async function sendOne(
  send: UsageSender,
  uid: string,
  batch: PendingBatch,
  meta: BatchMeta,
): Promise<SendOutcome> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  inFlight.add(batch.batchId);
  try {
    await Promise.race([
      new Promise<void>((resolve, reject) => {
        try {
          send(uid, batch, meta).then(resolve, reject);
        } catch (err) {
          reject(err);
        }
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject({ code: USAGE_SEND_TIMEOUT }),
          USAGE_LIMITS.sendTimeoutMs,
        );
      }),
    ]);
    return 'delivered';
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    // The create-only rule refuses an id that already landed: that batch is delivered.
    if (typeof code === 'string' && code.replace(/^firestore\//, '') === 'permission-denied') {
      return 'delivered';
    }
    if (isRetryableSendError(err)) return 'retry';
    console.warn('usage events: dropped batch', batch.batchId, code ?? String(err));
    return 'dropped';
  } finally {
    if (timer !== null) clearTimeout(timer);
    inFlight.delete(batch.batchId);
  }
}

/**
 * Cuts pending events into batches (persisted before any send), then sends the bound
 * uid's batches oldest first. Never rejects.
 */
export async function flushUsageEvents(): Promise<void> {
  const startEpoch = epoch;
  // The uid (queue) bound when the flush starts is the one every send in it uses.
  const state = current;
  try {
    if (state === null) return;
    await state.ready;
    const dev = await loadDevice();
    if (dev === null || startEpoch !== epoch) return;
    const send = sender;
    if (send === null) return; // keep everything queued until a sender is registered

    if (state.pending.length > 0) {
      while (state.pending.length > 0) {
        seq += 1;
        const { batch, rest } = cutBatch(state.pending, dev.installId, seq);
        state.batches.push(batch);
        state.pending = rest;
      }
      autoFlushQueued = false;
      // Both writes join their key's chain now, so this resolves after every earlier cut too.
      state.cutSaved = Promise.all([persistSeq(), persistQueue(state)]).then(() => undefined);
    }
    autoFlushQueued = false;
    // Every flush, including one that cut nothing, waits for the cut to be durable before sending.
    await state.cutSaved;
    if (startEpoch !== epoch) return;

    const meta = getBatchMeta(dev.installId);
    const attempted = new Set<string>();
    for (;;) {
      if (startEpoch !== epoch) return;
      const batch = state.batches.find(
        (b) => !inFlight.has(b.batchId) && !attempted.has(b.batchId),
      );
      if (!batch) return;
      attempted.add(batch.batchId);
      const outcome = await sendOne(send, state.uid as string, batch, meta);
      if (startEpoch !== epoch) return;
      if (outcome === 'retry') return; // the batches behind it would fail the same way
      state.batches = state.batches.filter((b) => b.batchId !== batch.batchId);
      await persistQueue(state);
    }
  } catch {
    // Never rejects; whatever was not delivered stays queued.
  } finally {
    if (startEpoch === epoch && state === current) autoFlushQueued = false;
  }
}

/**
 * Binds the logger to a uid (or to no uid). Binding the uid that is already bound does
 * nothing. Switching persists the old uid's queue under the old uid's key first, so
 * nothing tracked for one account ever lands in another's queue.
 */
export function bindUsageUser(uid: string | null): void {
  try {
    if ((current?.uid ?? null) === uid) return;
    const old = current;
    if (old !== null) void persistQueue(old);
    current = uid === null ? null : openQueue(prefKeyFor(USAGE_QUEUE_KEY_BASE, uid), uid);
    autoFlushQueued = false;
  } catch {
    // Never throws.
  }
}

/** Sets the function that writes one batch. Until one is set, flushes keep everything queued. */
export function registerUsageSender(next: UsageSender): void {
  sender = next;
}

export function resetUsageEventsForTests(): void {
  epoch += 1;
  for (const q of [current, preAuth]) {
    if (q?.persistTimer) clearTimeout(q.persistTimer);
  }
  sender = null;
  current = null;
  preAuth = null;
  device = null;
  seq = 0;
  inFlight.clear();
  keyChains.clear();
  autoFlushQueued = false;
}
