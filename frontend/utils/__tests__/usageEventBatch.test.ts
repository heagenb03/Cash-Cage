import {
  BATCH_FIELDS,
  PendingBatch,
  UsageEvent,
  capQueue,
  cutBatch,
  dropExpired,
  isDevBuild,
  isRetryableSendError,
  toBatchDoc,
  USAGE_SEND_TIMEOUT,
} from '@/utils/usageEventBatch';

const evs = (n: number, t = 0): UsageEvent[] =>
  Array.from({ length: n }, (_, i) => ({ n: 'app_open', t: t + i }));
const batch = (id: string, n: number): PendingBatch => ({ batchId: id, events: evs(n) });

describe('cutBatch', () => {
  it('takes up to 200', () => {
    const { batch: b, rest } = cutBatch(evs(250), 'abc', 7);
    expect(b.events).toHaveLength(200);
    expect(b.batchId).toBe('abc_7');
    expect(rest).toHaveLength(50);
  });
  it('takes all when fewer', () => {
    const { batch: b, rest } = cutBatch(evs(3), 'abc', 1);
    expect(b.events).toHaveLength(3);
    expect(rest).toEqual([]);
  });
});

describe('capQueue', () => {
  it('drops oldest from the oldest batch', () => {
    const r = capQueue(evs(150), [batch('a', 200), batch('b', 200)], 500);
    expect(r.batches[0].events).toHaveLength(150);
    expect(r.batches[1].events).toHaveLength(200);
    expect(r.pending).toHaveLength(150);
  });
  it('trims a single batch', () => {
    const r = capQueue(evs(480), [batch('a', 30)], 500);
    expect(r.batches[0].events).toHaveLength(20);
    expect(r.pending).toHaveLength(480);
  });
  it('removes an emptied batch then trims pending', () => {
    const r = capQueue(evs(505), [batch('a', 5)], 500);
    expect(r.batches).toEqual([]);
    expect(r.pending).toHaveLength(500);
  });
});

describe('dropExpired', () => {
  it('drops events older than the ttl', () => {
    const now = 1_000_000_000;
    const h = 3_600_000;
    const out = dropExpired(
      [{ n: 'app_open', t: now - 25 * h }, { n: 'app_open', t: now - h }],
      now,
      24 * h,
    );
    expect(out).toHaveLength(1);
    expect(out[0].t).toBe(now - h);
  });
});

describe('isDevBuild', () => {
  it.each([
    [true, 'production', true],
    [false, 'production', false],
    [false, 'preview', true],
    [false, undefined, true],
  ])('(%s,%s)->%s', (d, p, want) => {
    expect(isDevBuild(d, p)).toBe(want);
  });
});

describe('toBatchDoc', () => {
  it('writes exactly BATCH_FIELDS', () => {
    const doc = toBatchDoc(
      batch('a_1', 2),
      { installId: 'a', appVersion: '2.1.1', profile: 'production', platform: 'ios', dev: false },
      'TS',
    );
    expect(Object.keys(doc).sort()).toEqual([...BATCH_FIELDS].sort());
    expect(doc.schema).toBe(1);
    expect(doc.createdAt).toBe('TS');
  });
  it('never writes the client-only attempts count', () => {
    const doc = toBatchDoc(
      { ...batch('a_1', 2), attempts: 2 },
      { installId: 'a', appVersion: '2.1.1', profile: 'production', platform: 'ios', dev: false },
      'TS',
    );
    expect(Object.keys(doc).sort()).toEqual([...BATCH_FIELDS].sort());
    expect('attempts' in doc).toBe(false);
  });
});

describe('isRetryableSendError', () => {
  it.each(['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal', 'aborted', 'unknown'])(
    '%s retryable',
    (code) => expect(isRetryableSendError({ code })).toBe(true),
  );
  it('timeout sentinel retryable', () => {
    expect(isRetryableSendError({ code: USAGE_SEND_TIMEOUT })).toBe(true);
  });
  it('others not', () => {
    expect(isRetryableSendError({ code: 'invalid-argument' })).toBe(false);
    expect(isRetryableSendError({ code: 'permission-denied' })).toBe(false);
    expect(isRetryableSendError(new Error('x'))).toBe(false);
    expect(isRetryableSendError(null)).toBe(false);
  });
});
