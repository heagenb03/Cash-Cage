import AsyncStorage from '@react-native-async-storage/async-storage';

import { USAGE_LAST_OPEN_KEY_BASE, USAGE_QUEUE_KEY_BASE } from '@/constants/usageEvents';
import type { PendingBatch, UsageEvent } from '@/constants/usageEvents';
import {
  adoptPreAuthEvents,
  bindUsageUser,
  discardUsageEvents,
  dropPreAuthEvents,
  flushUsageEvents,
  registerUsageSender,
  resetUsageEventsForTests,
  track,
} from '@/services/usageEvents';
import { USAGE_SEND_TIMEOUT } from '@/utils/usageEventBatch';

const QUEUE_KEY = 'cc.usageQueue:u1';

let sender: jest.Mock<Promise<void>, [string, PendingBatch, unknown]>;

/** Lets every queued promise chain (AsyncStorage mock, flush steps) run to completion. */
async function settle(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    await Promise.resolve();
  }
}

async function stored(): Promise<{ pending: UsageEvent[]; batches: PendingBatch[] } | null> {
  const raw = await AsyncStorage.getItem(QUEUE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

function sentBatches(): PendingBatch[] {
  return sender.mock.calls.map((c) => c[1]);
}

beforeEach(async () => {
  jest.useFakeTimers();
  resetUsageEventsForTests();
  await AsyncStorage.clear();
  sender = jest.fn(async (_uid: string, _batch: PendingBatch, _meta: unknown) => undefined);
  registerUsageSender(sender);
});

afterEach(() => {
  resetUsageEventsForTests();
  jest.useRealTimers();
});

describe('usage events logger', () => {
  it('strips undefined props', async () => {
    bindUsageUser('u1');
    track('paywall_shown', { trigger: undefined } as unknown as { trigger: string });
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(1);
    const event = sentBatches()[0].events[0];
    expect(event.n).toBe('paywall_shown');
    expect(event.p === undefined || !('trigger' in event.p)).toBe(true);
  });

  it('drops a batch on a non-retryable error and sends the next', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify({
        pending: [],
        batches: [
          { batchId: 'i_1', events: [{ n: 'buyin_added', t: 1 }] },
          { batchId: 'i_2', events: [{ n: 'cashout_added', t: 2 }] },
        ],
      }),
    );
    sender.mockImplementationOnce(() => Promise.reject({ code: 'invalid-argument' }));
    bindUsageUser('u1');
    await flushUsageEvents();
    expect(sentBatches().map((b) => b.batchId)).toEqual(['i_1', 'i_2']);
    expect((await stored())?.batches).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0])).toContain('invalid-argument');
    warn.mockRestore();
  });

  it('does not import firebaseService', () => {
    jest.isolateModules(() => {
      jest.doMock('@/services/firebaseService', () => {
        throw new Error('imported');
      });
      expect(() => require('@/services/usageEvents')).not.toThrow();
    });
    jest.dontMock('@/services/firebaseService');
  });

  it('track appends and persists after 5 s', async () => {
    bindUsageUser('u1');
    track('buyin_added');
    await settle();
    await jest.advanceTimersByTimeAsync(4999);
    await settle();
    expect(await stored()).toBeNull();
    await jest.advanceTimersByTimeAsync(1);
    await settle();
    const value = await stored();
    expect(value?.pending).toHaveLength(1);
    expect(value?.pending[0].n).toBe('buyin_added');
  });

  it('flushes at 50 events', async () => {
    bindUsageUser('u1');
    for (let i = 0; i < 50; i++) track('buyin_added');
    await settle();
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sentBatches()[0].events).toHaveLength(50);
    expect(sentBatches()[0].batchId).toMatch(/_1$/);
  });

  it('splits 250 pending into batches of 200 and 50', async () => {
    bindUsageUser('u1');
    for (let i = 0; i < 250; i++) track('buyin_added');
    await flushUsageEvents();
    await settle();
    expect(sender).toHaveBeenCalledTimes(2);
    const byId = Object.fromEntries(sentBatches().map((b) => [b.batchId.split('_').pop(), b]));
    expect(byId['1'].events).toHaveLength(200);
    expect(byId['2'].events).toHaveLength(50);
  });

  it('a concurrent flush never sends before the cut is persisted', async () => {
    const mockStore = (AsyncStorage as unknown as { __INTERNAL_MOCK_STORAGE__: Record<string, string> })
      .__INTERNAL_MOCK_STORAGE__;
    const seen: { id: string; seq: string | undefined; queued: boolean }[] = [];
    sender.mockImplementation(async (_uid, batch) => {
      const raw = mockStore[QUEUE_KEY];
      const queued =
        raw !== undefined &&
        (JSON.parse(raw) as { batches: PendingBatch[] }).batches.some(
          (b) => b.batchId === batch.batchId,
        );
      seen.push({ id: batch.batchId, seq: mockStore['cc.usageSeq'], queued });
    });
    bindUsageUser('u1');
    for (let i = 0; i < 250; i++) track('buyin_added');
    void flushUsageEvents();
    await flushUsageEvents();
    await settle();
    expect(seen.map((s) => s.id.split('_').pop())).toEqual(['1', '2']);
    expect(seen.every((s) => s.seq === '2' && s.queued)).toBe(true);
  });

  it('drops a batch whose sender throws synchronously and sends the next', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify({
        pending: [],
        batches: [
          { batchId: 'i_1', events: [{ n: 'buyin_added', t: 1 }] },
          { batchId: 'i_2', events: [{ n: 'cashout_added', t: 2 }] },
        ],
      }),
    );
    sender.mockImplementationOnce(() => {
      throw new Error('bad doc');
    });
    bindUsageUser('u1');
    await flushUsageEvents();
    expect(sentBatches().map((b) => b.batchId)).toEqual(['i_1', 'i_2']);
    expect((await stored())?.batches).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('removes a batch on success', async () => {
    bindUsageUser('u1');
    track('buyin_added');
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(1);
    expect((await stored())?.batches).toEqual([]);
  });

  it('keeps a batch on a first-attempt permission-denied and resends it under the same id', async () => {
    // Right after sign-up the rules can deny transiently: nothing landed yet.
    sender.mockImplementationOnce(() => Promise.reject({ code: 'permission-denied' }));
    bindUsageUser('u1');
    track('buyin_added');
    track('cashout_added');
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(1);
    const id = sentBatches()[0].batchId;
    expect((await stored())?.batches.map((b) => [b.batchId, b.attempts])).toEqual([[id, 1]]);
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(2);
    expect(sentBatches()[1].batchId).toBe(id);
    expect((await stored())?.batches).toEqual([]);
  });

  it('a first-attempt permission-denied stops the flush', async () => {
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify({
        pending: [],
        batches: [
          { batchId: 'i_1', events: [{ n: 'buyin_added', t: 1 }] },
          { batchId: 'i_2', events: [{ n: 'cashout_added', t: 2 }] },
        ],
      }),
    );
    sender.mockImplementationOnce(() => Promise.reject({ code: 'firestore/permission-denied' }));
    bindUsageUser('u1');
    await flushUsageEvents();
    expect(sentBatches().map((b) => b.batchId)).toEqual(['i_1']);
    expect((await stored())?.batches.map((b) => b.batchId)).toEqual(['i_1', 'i_2']);
  });

  it('removes a batch on a second-attempt permission-denied (it already landed)', async () => {
    sender.mockImplementationOnce(() => Promise.reject({ code: 'unavailable' }));
    sender.mockImplementationOnce(() => Promise.reject({ code: 'permission-denied' }));
    bindUsageUser('u1');
    track('buyin_added');
    await flushUsageEvents();
    expect((await stored())?.batches).toHaveLength(1);
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(2);
    expect((await stored())?.batches).toEqual([]);
  });

  it('two first-attempt-style denials: the second one removes the batch', async () => {
    sender.mockImplementation(() => Promise.reject({ code: 'permission-denied' }));
    bindUsageUser('u1');
    track('buyin_added');
    await flushUsageEvents();
    expect((await stored())?.batches).toHaveLength(1);
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(2);
    expect((await stored())?.batches).toEqual([]);
  });

  it('drops a batch denied on its third attempt', async () => {
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify({
        pending: [],
        batches: [{ batchId: 'i_1', attempts: 2, events: [{ n: 'buyin_added', t: 1 }] }],
      }),
    );
    sender.mockImplementationOnce(() => Promise.reject({ code: 'permission-denied' }));
    bindUsageUser('u1');
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(1);
    expect((await stored())?.batches).toEqual([]);
  });

  it('a stored batch without attempts counts as never attempted', async () => {
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify({
        pending: [],
        batches: [{ batchId: 'i_1', events: [{ n: 'buyin_added', t: 1 }] }],
      }),
    );
    sender.mockImplementationOnce(() => Promise.reject({ code: 'permission-denied' }));
    bindUsageUser('u1');
    await flushUsageEvents();
    expect((await stored())?.batches.map((b) => [b.batchId, b.attempts])).toEqual([['i_1', 1]]);
  });

  it('persists the attempt count before the send starts', async () => {
    const mockStore = (AsyncStorage as unknown as { __INTERNAL_MOCK_STORAGE__: Record<string, string> })
      .__INTERNAL_MOCK_STORAGE__;
    const seen: (number | undefined)[] = [];
    // Kill simulation: what storage holds while the write is in flight is what a restart sees.
    sender.mockImplementation(async (_uid, batch) => {
      const raw = mockStore[QUEUE_KEY];
      const b = (JSON.parse(raw) as { batches: PendingBatch[] }).batches.find(
        (x) => x.batchId === batch.batchId,
      );
      seen.push(b?.attempts);
      throw { code: 'unavailable' };
    });
    bindUsageUser('u1');
    track('buyin_added');
    await flushUsageEvents();
    await flushUsageEvents();
    expect(seen).toEqual([1, 2]);
  });

  it('a concurrent flush never sends a batch whose attempt is still being persisted', async () => {
    const setItem = AsyncStorage.setItem as jest.Mock;
    const original = setItem.getMockImplementation()!;
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify({
        pending: [],
        batches: [{ batchId: 'i_1', events: [{ n: 'buyin_added', t: 1 }] }],
      }),
    );
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let holdNext = false;
    setItem.mockImplementation(async (key: string, value: string) => {
      if (key === QUEUE_KEY && holdNext) {
        holdNext = false;
        await held;
      }
      return original(key, value);
    });
    try {
      sender.mockImplementation(() => Promise.reject({ code: 'permission-denied' }));
      bindUsageUser('u1');
      holdNext = true;
      const first = flushUsageEvents();
      await settle();
      const second = flushUsageEvents();
      await settle();
      release();
      await Promise.all([first, second]);
      await settle();
      expect(sender).toHaveBeenCalledTimes(1);
      expect((await stored())?.batches.map((b) => [b.batchId, b.attempts])).toEqual([['i_1', 1]]);
    } finally {
      setItem.mockImplementation(original);
    }
  });

  it('keeps a batch on unavailable error', async () => {
    sender.mockImplementationOnce(() => Promise.reject({ code: 'unavailable' }));
    bindUsageUser('u1');
    track('buyin_added');
    await flushUsageEvents();
    const id = sentBatches()[0].batchId;
    expect((await stored())?.batches.map((b) => b.batchId)).toEqual([id]);
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(2);
    expect(sentBatches()[1].batchId).toBe(id);
    expect((await stored())?.batches).toEqual([]);
  });

  it('resends a timed-out batch under the same id', async () => {
    sender.mockImplementationOnce(() => new Promise<void>(() => undefined));
    bindUsageUser('u1');
    track('buyin_added');
    const first = flushUsageEvents();
    await settle();
    expect(sender).toHaveBeenCalledTimes(1);
    // Still in flight: a second flush must not send it again.
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(15000);
    await first;
    expect((await stored())?.batches).toHaveLength(1);
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(2);
    expect(sentBatches()[1].batchId).toBe(sentBatches()[0].batchId);
  });

  it('rejects a timed-out send with the retryable timeout code', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    sender.mockImplementationOnce(() => new Promise<void>(() => undefined));
    bindUsageUser('u1');
    track('buyin_added');
    const first = flushUsageEvents();
    await settle();
    await jest.advanceTimersByTimeAsync(15000);
    await first;
    expect(warn).not.toHaveBeenCalled();
    expect((await stored())?.batches).toHaveLength(1);
    expect(USAGE_SEND_TIMEOUT).toBe('usage-send-timeout');
    warn.mockRestore();
  });

  it('caps the queue at 500 by dropping the oldest', async () => {
    sender.mockImplementation(() => new Promise<void>(() => undefined));
    bindUsageUser('u1');
    const start = 1_000_000;
    for (let i = 0; i < 600; i++) {
      jest.setSystemTime(start + i);
      track('buyin_added');
    }
    await settle();
    await jest.advanceTimersByTimeAsync(15000);
    await settle();
    const value = await stored();
    const all = [...(value?.batches.flatMap((b) => b.events) ?? []), ...(value?.pending ?? [])];
    expect(all).toHaveLength(500);
    expect(all[0].t).toBe(start + 100);
  });

  it('restores cut batches after restart', async () => {
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify({
        pending: [],
        batches: [{ batchId: 'i_3', events: [{ n: 'buyin_added', t: 5 }] }],
      }),
    );
    resetUsageEventsForTests();
    registerUsageSender(sender);
    bindUsageUser('u1');
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender.mock.calls[0][0]).toBe('u1');
    expect(sentBatches()[0].batchId).toBe('i_3');
  });

  it('keeps events tracked before hydration', async () => {
    let resolveLoad: (v: string | null) => void = () => undefined;
    (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<string | null>((r) => {
          resolveLoad = r;
        }),
    );
    bindUsageUser('u1');
    await settle();
    jest.setSystemTime(100);
    track('buyin_added');
    jest.setSystemTime(101);
    track('cashout_added');
    resolveLoad(
      JSON.stringify({
        pending: [
          { n: 'game_created', t: 1, p: { source: 'home' } },
          { n: 'player_added', t: 2, p: { fromSaved: false } },
          { n: 'player_added', t: 3, p: { fromSaved: true } },
        ],
        batches: [],
      }),
    );
    await flushUsageEvents();
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sentBatches()[0].events.map((e) => e.t)).toEqual([1, 2, 3, 100, 101]);
  });

  it('track never throws', async () => {
    const rejected = jest.fn();
    process.on('unhandledRejection', rejected);
    (AsyncStorage.setItem as jest.Mock).mockImplementation(() => Promise.reject(new Error('disk')));
    try {
      bindUsageUser('u1');
      expect(() => track('app_open', { cold: true, daysSinceLastOpen: null })).not.toThrow();
      await jest.advanceTimersByTimeAsync(5000);
      await settle();
      await flushUsageEvents();
      await settle();
      // Real timers let Node report any unhandled rejection before we look.
      jest.useRealTimers();
      await new Promise((r) => setImmediate(r));
      expect(rejected).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', rejected);
      (AsyncStorage.setItem as jest.Mock).mockImplementation(async (key: string, value: string) => {
        await AsyncStorage.multiSet([[key, value]]);
        return null;
      });
    }
  });

  it('never sends A events under B after a uid switch', async () => {
    bindUsageUser('uA');
    track('buyin_added');
    bindUsageUser('uB');
    await settle();
    const a = JSON.parse((await AsyncStorage.getItem('cc.usageQueue:uA')) ?? 'null');
    expect(a.pending).toHaveLength(1);
    await flushUsageEvents();
    expect(sender).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem('cc.usageQueue:uB')).toBeNull();
  });

  it('keeps pre-auth events in the device pre-auth key', async () => {
    track('signup_viewed', { method: 'email' });
    await jest.advanceTimersByTimeAsync(5000);
    await settle();
    const raw = await AsyncStorage.getItem('cc.usagePreAuth');
    expect(JSON.parse(raw ?? '[]')).toHaveLength(1);
    await flushUsageEvents();
    expect(sender).not.toHaveBeenCalled();
  });

  it('ACCOUNT_KEY_BASES includes the usage keys', () => {
    // accountKeys pulls in firebaseService through savedPlayersService; stub it here only.
    jest.isolateModules(() => {
      jest.doMock('@/services/firebaseService', () => ({}));
      const { ACCOUNT_KEY_BASES } = require('@/services/accountKeys') as {
        ACCOUNT_KEY_BASES: readonly string[];
      };
      expect(ACCOUNT_KEY_BASES).toContain(USAGE_QUEUE_KEY_BASE);
      expect(ACCOUNT_KEY_BASES).toContain(USAGE_LAST_OPEN_KEY_BASE);
    });
    jest.dontMock('@/services/firebaseService');
  });
});

describe('accounts', () => {
  const PRE_AUTH_KEY = 'cc.usagePreAuth';

  async function raw(key: string): Promise<unknown> {
    const value = await AsyncStorage.getItem(key);
    return value === null ? null : JSON.parse(value);
  }

  async function persistedPreAuth(): Promise<void> {
    await jest.advanceTimersByTimeAsync(5000);
    await settle();
  }

  it('pre-auth events are persisted device-wide', async () => {
    track('signup_viewed', { method: 'email' });
    await settle();
    expect(await raw(PRE_AUTH_KEY)).toBeNull();
    await persistedPreAuth();
    const events = (await raw(PRE_AUTH_KEY)) as UsageEvent[];
    expect(events.map((e) => e.n)).toEqual(['signup_viewed']);
  });

  it('adoptPreAuthEvents moves them to the new uid', async () => {
    track('signup_viewed', { method: 'email' });
    await persistedPreAuth();
    adoptPreAuthEvents('u1');
    track('signup_completed', { method: 'email' });
    await settle();
    const q = (await raw(QUEUE_KEY)) as { pending: UsageEvent[] };
    expect(q.pending.map((e) => e.n)).toEqual(['signup_viewed', 'signup_completed']);
    expect(await raw(PRE_AUTH_KEY)).toBeNull();
  });

  it('adopt works when the uid is already bound', async () => {
    track('signup_viewed', { method: 'google' });
    await persistedPreAuth();
    bindUsageUser('u1');
    track('app_open', { cold: false, daysSinceLastOpen: null });
    adoptPreAuthEvents('u1');
    await settle();
    const q = (await raw(QUEUE_KEY)) as { pending: UsageEvent[] };
    expect(q.pending.map((e) => e.n)).toEqual(['signup_viewed', 'app_open']);
    expect(await raw(PRE_AUTH_KEY)).toBeNull();
  });

  it('adopt picks up pre-auth events stored before a restart', async () => {
    await AsyncStorage.setItem(
      PRE_AUTH_KEY,
      JSON.stringify([{ n: 'signup_viewed', t: Date.now(), p: { method: 'apple' } }]),
    );
    adoptPreAuthEvents('u1');
    await settle();
    const q = (await raw(QUEUE_KEY)) as { pending: UsageEvent[] };
    expect(q.pending.map((e) => e.n)).toEqual(['signup_viewed']);
    expect(await raw(PRE_AUTH_KEY)).toBeNull();
  });

  it('adopt drops pre-auth events older than 24 h', async () => {
    jest.setSystemTime(1_000_000_000);
    track('signup_viewed', { method: 'email' });
    jest.setSystemTime(1_000_000_000 + 86_400_000 - 1000);
    track('signup_submitted', { method: 'email' });
    jest.setSystemTime(1_000_000_000 + 86_400_000 + 1);
    adoptPreAuthEvents('u1');
    await settle();
    const q = (await raw(QUEUE_KEY)) as { pending: UsageEvent[] };
    expect(q.pending.map((e) => e.n)).toEqual(['signup_submitted']);
  });

  it('sign-in to an existing account drops pre-auth events', async () => {
    track('signup_viewed', { method: 'email' });
    await persistedPreAuth();
    dropPreAuthEvents();
    bindUsageUser('u2');
    track('profile_viewed');
    await settle();
    await persistedPreAuth();
    const q = (await raw('cc.usageQueue:u2')) as { pending: UsageEvent[] };
    expect(q.pending.map((e) => e.n)).toEqual(['profile_viewed']);
    expect(await raw(PRE_AUTH_KEY)).toBeNull();
    // A later adopt (another sign-up on this device) finds nothing left.
    adoptPreAuthEvents('u3');
    await settle();
    const q3 = (await raw('cc.usageQueue:u3')) as { pending: UsageEvent[] };
    expect(q3.pending).toEqual([]);
  });

  it('drop removes stored pre-auth events not yet loaded', async () => {
    await AsyncStorage.setItem(
      PRE_AUTH_KEY,
      JSON.stringify([{ n: 'signup_viewed', t: Date.now(), p: { method: 'apple' } }]),
    );
    dropPreAuthEvents();
    await settle();
    expect(await raw(PRE_AUTH_KEY)).toBeNull();
    adoptPreAuthEvents('u1');
    await settle();
    expect(((await raw(QUEUE_KEY)) as { pending: UsageEvent[] }).pending).toEqual([]);
  });

  it('events tracked after switching uid go to the new uid', async () => {
    bindUsageUser('u1');
    track('buyin_added');
    bindUsageUser('u2');
    track('cashout_added');
    await settle();
    await persistedPreAuth();
    const q1 = (await raw('cc.usageQueue:u1')) as { pending: UsageEvent[] };
    const q2 = (await raw('cc.usageQueue:u2')) as { pending: UsageEvent[] };
    expect(q1.pending.map((e) => e.n)).toEqual(['buyin_added']);
    expect(q2.pending.map((e) => e.n)).toEqual(['cashout_added']);
  });

  it('discardUsageEvents clears the queue and ignores a late send result', async () => {
    let resolveSend!: () => void;
    sender.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          resolveSend = r;
        }),
    );
    bindUsageUser('u1');
    track('buyin_added');
    const flush = flushUsageEvents();
    await settle();
    expect(sender).toHaveBeenCalledTimes(1);
    expect(await raw(QUEUE_KEY)).not.toBeNull(); // the cut was persisted
    // A pending throttled persist on the same queue object.
    track('cashout_added');
    discardUsageEvents('u1');
    resolveSend();
    await flush;
    await settle();
    await jest.advanceTimersByTimeAsync(5000);
    await settle();
    // Sign-out after the deletion.
    bindUsageUser(null);
    await settle();
    await jest.advanceTimersByTimeAsync(5000);
    await settle();
    expect(await AsyncStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('discard removes the key after a write already in flight lands', async () => {
    const setItem = AsyncStorage.setItem as jest.Mock;
    const original = setItem.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let heldOnce = false;
    setItem.mockImplementation(async (key: string, value: string) => {
      if (key === QUEUE_KEY && !heldOnce) {
        heldOnce = true;
        await held;
      }
      return original(key, value);
    });
    try {
      bindUsageUser('u1');
      track('buyin_added');
      await jest.advanceTimersByTimeAsync(5000);
      await settle();
      expect(heldOnce).toBe(true);
      discardUsageEvents('u1');
      await settle();
      release();
      await settle();
      expect(await AsyncStorage.getItem(QUEUE_KEY)).toBeNull();
    } finally {
      setItem.mockImplementation(original);
    }
  });

  it('discarding a uid no longer bound stops its in-flight flush', async () => {
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify({
        pending: [],
        batches: [
          { batchId: 'i_1', events: [{ n: 'buyin_added', t: 1 }] },
          { batchId: 'i_2', events: [{ n: 'cashout_added', t: 2 }] },
        ],
      }),
    );
    let resolveSend!: () => void;
    sender.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          resolveSend = r;
        }),
    );
    bindUsageUser('u1');
    const flush = flushUsageEvents();
    await settle();
    expect(sender).toHaveBeenCalledTimes(1);
    bindUsageUser('u2');
    discardUsageEvents('u1');
    resolveSend();
    await flush;
    await settle();
    expect(sender).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('a flush not yet cut when its uid is discarded sends and writes nothing', async () => {
    const getItem = AsyncStorage.getItem as jest.Mock;
    const original = getItem.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let heldOnce = false;
    getItem.mockImplementation(async (key: string) => {
      if (key === 'cc.usageInstallId' && !heldOnce) {
        heldOnce = true;
        await held;
      }
      return original(key);
    });
    try {
      bindUsageUser('u1');
      track('buyin_added');
      const flush = flushUsageEvents();
      await settle();
      expect(heldOnce).toBe(true);
      bindUsageUser('u2');
      await settle();
      discardUsageEvents('u1');
      release();
      await flush;
      await settle();
      expect(sender).not.toHaveBeenCalled();
      expect(await AsyncStorage.getItem(QUEUE_KEY)).toBeNull();
    } finally {
      getItem.mockImplementation(original);
    }
  });

  it('tracks after discard are dropped, not pre-auth queued', async () => {
    bindUsageUser('u1');
    discardUsageEvents('u1');
    track('profile_viewed');
    await settle();
    await jest.advanceTimersByTimeAsync(5000);
    await settle();
    expect(await AsyncStorage.getItem(PRE_AUTH_KEY)).toBeNull();
    expect(await AsyncStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('sign-out after a deletion unmutes into the pre-auth queue', async () => {
    bindUsageUser('u1');
    discardUsageEvents('u1');
    bindUsageUser(null);
    track('signup_viewed', { method: 'email' });
    await persistedPreAuth();
    expect(((await raw(PRE_AUTH_KEY)) as UsageEvent[]).map((e) => e.n)).toEqual(['signup_viewed']);
    expect(await AsyncStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('rebinding after a cancelled deletion resumes logging', async () => {
    bindUsageUser('u1');
    track('buyin_added');
    discardUsageEvents('u1');
    bindUsageUser('u1');
    track('profile_viewed');
    await settle();
    await jest.advanceTimersByTimeAsync(5000);
    await settle();
    const q = (await raw(QUEUE_KEY)) as { pending: UsageEvent[] };
    expect(q.pending.map((e) => e.n)).toEqual(['profile_viewed']);
  });
});
