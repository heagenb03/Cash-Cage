import {
  USAGE_LIMITS,
  type BatchMeta,
  type PendingBatch,
  type UsageEvent,
} from '@/constants/usageEvents';

export type { BatchMeta, PendingBatch, UsageEvent };

/** Error code the logger rejects with when a send exceeds `sendTimeoutMs`. Retryable. */
export const USAGE_SEND_TIMEOUT = 'usage-send-timeout';

/** Must match the keys allowed by the /users/{uid}/events rule in firestore.rules. */
export const BATCH_FIELDS = [
  'schema',
  'batchId',
  'installId',
  'appVersion',
  'profile',
  'platform',
  'dev',
  'createdAt',
  'events',
] as const;

const RETRYABLE_CODES: ReadonlySet<string> = new Set([
  USAGE_SEND_TIMEOUT,
  'unavailable',
  'deadline-exceeded',
  'resource-exhausted',
  'internal',
  'aborted',
  'unknown',
]);

export function cutBatch(
  pending: UsageEvent[],
  installId: string,
  seq: number,
): { batch: PendingBatch; rest: UsageEvent[] } {
  const max = USAGE_LIMITS.maxPerBatch;
  return {
    batch: { batchId: `${installId}_${seq}`, events: pending.slice(0, max) },
    rest: pending.slice(max),
  };
}

/** Drops oldest events first: from the oldest batch onward, then from pending. */
export function capQueue(
  pending: UsageEvent[],
  batches: PendingBatch[],
  cap: number,
): { pending: UsageEvent[]; batches: PendingBatch[] } {
  let excess =
    pending.length + batches.reduce((sum, b) => sum + b.events.length, 0) - cap;
  if (excess <= 0) return { pending, batches };

  const outBatches: PendingBatch[] = [];
  for (const b of batches) {
    if (excess <= 0) {
      outBatches.push(b);
      continue;
    }
    const drop = Math.min(excess, b.events.length);
    excess -= drop;
    if (drop < b.events.length) {
      outBatches.push({ ...b, events: b.events.slice(drop) });
    }
  }
  const outPending = excess > 0 ? pending.slice(excess) : pending;
  return { pending: outPending, batches: outBatches };
}

export function dropExpired(
  events: UsageEvent[],
  now: number,
  ttlMs: number,
): UsageEvent[] {
  return events.filter((e) => now - e.t <= ttlMs);
}

/** Anything other than a production-profile release build counts as dev. */
export function isDevBuild(devFlag: boolean, profile: string | undefined): boolean {
  return devFlag || profile !== 'production';
}

export function toBatchDoc(
  batch: PendingBatch,
  meta: BatchMeta,
  createdAt: unknown,
): Record<string, unknown> {
  return {
    schema: 1,
    batchId: batch.batchId,
    installId: meta.installId,
    appVersion: meta.appVersion,
    profile: meta.profile,
    platform: meta.platform,
    dev: meta.dev,
    createdAt,
    events: batch.events,
  };
}

export function isRetryableSendError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code !== 'string') return false;
  // Firestore may prefix codes with "firestore/" in some SDK builds.
  return RETRYABLE_CODES.has(code.replace(/^firestore\//, ''));
}
