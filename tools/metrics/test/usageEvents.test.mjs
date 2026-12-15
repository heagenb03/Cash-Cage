import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeUsageMetrics } from '../lib/usageEvents.mjs';

const DAY = 86_400_000;
const to = Date.UTC(2026, 11, 14, 23, 59, 59, 999);
const from = to - 30 * DAY;
const opts = { from, to, quietDays: 14 };
const byId = (ms) => Object.fromEntries(ms.map((m) => [m.id, m]));
const ev = (n, t, p) => (p ? { n, t, p } : { n, t });

// u1: active, 2.1.1; u2: 2.1.2, quiet 20 days, last event paywall_dismissed.
const b1 = {
  createdAtMs: to - 2 * DAY, appVersion: '2.1.1', dev: false,
  events: [
    ev('signup_completed', to - 10 * DAY, { method: 'email' }),
    ev('app_open', to - 9 * DAY, { cold: true, daysSinceLastOpen: null }),
    ev('game_completed', to - 8 * DAY, { players: 4, durationMinutes: 120, reopened: false }),
  ],
};
const b1b = {
  createdAtMs: to - DAY, appVersion: '2.1.1', dev: false,
  events: [
    ev('app_open', to - 2 * DAY, { cold: true, daysSinceLastOpen: 1 }),
    ev('app_open', to - 2 * DAY + 5, { cold: false, daysSinceLastOpen: 0 }),
    ev('game_completed', to - 2 * DAY + 9, { players: 5, durationMinutes: 60, reopened: false }),
    ev('game_completed', to - 2 * DAY + 10, { players: 5, durationMinutes: 9999, reopened: true }),
    ev('paywall_shown', to - DAY, { trigger: 'stat:sharpest' }),
    ev('paywall_dismissed', to - DAY + 1, { trigger: 'stat:sharpest' }),
  ],
};
const quietBatch = {
  createdAtMs: to - 20 * DAY, appVersion: '2.1.2', dev: false,
  events: [
    ev('app_open', to - 21 * DAY, { cold: true, daysSinceLastOpen: null }),
    ev('paywall_shown', to - 20 * DAY - 5, { trigger: 'players' }),
    ev('paywall_dismissed', to - 20 * DAY, { trigger: 'players' }),
  ],
};
const devBatch = {
  createdAtMs: to - DAY, appVersion: '9.9.9', dev: true,
  events: [ev('app_open', to, { cold: true, daysSinceLastOpen: 0 }), ev('buyin_added', to)],
};
const input = () => ({
  batchesByUid: { u1: [b1b, b1], u2: [quietBatch], u3: [devBatch] },
  latestByUid: { u1: [b1b, b1], u2: [quietBatch], u3: [devBatch] },
});
const m = () => byId(computeUsageMetrics(input(), opts));

test('accountsSending counts accounts with a non-dev batch, by app version', () => {
  const a = m()['usage.accountsSending'];
  assert.equal(a.value, 2);
  assert.deepEqual(a.breakdown, { byAppVersion: { '2.1.1': 1, '2.1.2': 1 } });
  assert.equal(a.source, 'firestore');
});

test('feature gives accounts and median per account, dev ignored', () => {
  const f = m()['usage.feature'];
  assert.equal(f.value, 2);
  assert.deepEqual(f.breakdown.app_open, { accounts: 2, medianPerAccount: 2 });
  assert.deepEqual(f.breakdown.game_completed, { accounts: 1, medianPerAccount: 3 });
  assert.equal(f.breakdown.buyin_added, undefined);
});

test('lastEventBeforeQuiet counts quiet accounts by last event', () => {
  const q = m()['usage.lastEventBeforeQuiet'];
  assert.equal(q.value, 1);
  assert.deepEqual(q.breakdown, { paywall_dismissed: 1 });
});

test('lastEventBeforeQuiet uses latestByUid outside the window', () => {
  const old = { ...quietBatch, createdAtMs: to - 60 * DAY };
  const r = byId(computeUsageMetrics(
    { batchesByUid: {}, latestByUid: { u9: [old] } }, opts));
  assert.deepEqual(r['usage.lastEventBeforeQuiet'].breakdown, { paywall_dismissed: 1 });
  assert.equal(r['usage.accountsSending'].value, 0);
});

test('lastEventBeforeQuiet skips the app_background the app logs before every flush', () => {
  // Realistic: the app tracks app_background and then flushes, so a batch ends with it.
  const ended = {
    createdAtMs: to - 20 * DAY, appVersion: '2.1.1', dev: false,
    events: [
      ev('app_open', to - 20 * DAY - 100, { cold: true, daysSinceLastOpen: 3 }),
      ev('summary_viewed', to - 20 * DAY - 50, { readOnly: false }),
      ev('app_background', to - 20 * DAY - 10, { sessionSeconds: 90 }),
    ],
  };
  const r = byId(computeUsageMetrics({ batchesByUid: {}, latestByUid: { u5: [ended] } }, opts));
  assert.equal(r['usage.lastEventBeforeQuiet'].value, 1);
  assert.deepEqual(r['usage.lastEventBeforeQuiet'].breakdown, { summary_viewed: 1 });
});

test('lastEventBeforeQuiet looks into the older batch when the newest is lifecycle only', () => {
  const older = {
    createdAtMs: to - 25 * DAY, appVersion: '2.1.1', dev: false,
    events: [
      ev('player_added', to - 25 * DAY - 30, { fromSaved: false }),
      ev('buyin_added', to - 25 * DAY - 20),
      ev('app_background', to - 25 * DAY - 10, { sessionSeconds: 600 }),
    ],
  };
  const newest = {
    createdAtMs: to - 20 * DAY, appVersion: '2.1.1', dev: false,
    events: [
      // Event t can be skewed: batch order wins over t across batches.
      ev('app_open', to - 30 * DAY, { cold: false, daysSinceLastOpen: 5 }),
      ev('app_background', to - 30 * DAY + 5, { sessionSeconds: 5 }),
    ],
  };
  const r = byId(computeUsageMetrics(
    { batchesByUid: {}, latestByUid: { u6: [older, newest] } }, opts));
  assert.deepEqual(r['usage.lastEventBeforeQuiet'].breakdown, { buyin_added: 1 });
});

test('lastEventBeforeQuiet ties on t go to the later event in the batch', () => {
  const b = {
    createdAtMs: to - 20 * DAY, appVersion: '2.1.1', dev: false,
    events: [ev('buyin_added', to - 20 * DAY), ev('cashout_added', to - 20 * DAY)],
  };
  const r = byId(computeUsageMetrics({ batchesByUid: {}, latestByUid: { u7: [b] } }, opts));
  assert.deepEqual(r['usage.lastEventBeforeQuiet'].breakdown, { cashout_added: 1 });
});

test('lastEventBeforeQuiet counts lifecycle-only accounts as opened_only', () => {
  const b = {
    createdAtMs: to - 20 * DAY, appVersion: '2.1.1', dev: false,
    events: [
      ev('app_open', to - 20 * DAY - 9, { cold: true, daysSinceLastOpen: null }),
      ev('app_background', to - 20 * DAY - 2, { sessionSeconds: 7 }),
    ],
  };
  const devB = {
    createdAtMs: to - 21 * DAY, appVersion: '9.9.9', dev: true,
    events: [ev('buyin_added', to - 21 * DAY)],
  };
  const r = byId(computeUsageMetrics(
    { batchesByUid: {}, latestByUid: { u8: [b, devB] } }, opts));
  assert.equal(r['usage.lastEventBeforeQuiet'].value, 1);
  assert.deepEqual(r['usage.lastEventBeforeQuiet'].breakdown, { opened_only: 1 });
});

test('game length ignores reopened completions', () => {
  assert.equal(m()['usage.gameLengthMinutesMedian'].value, 90);
});

test('sessionsPerAccountMedian counts app_open', () => {
  assert.equal(m()['usage.sessionsPerAccountMedian'].value, 2);
});

test('signupToFirstCompleted is days from signup to first later game_completed', () => {
  assert.equal(m()['usage.signupToFirstCompletedDaysMedian'].value, 2);
});

test('paywall breakdown per trigger', () => {
  assert.deepEqual(m()['usage.paywall'].breakdown, {
    'stat:sharpest': { shown: 1, purchased: 0, restored: 0, dismissed: 1 },
    players: { shown: 1, purchased: 0, restored: 0, dismissed: 1 },
  });
});

test('windows by createdAt even when event t is skewed', () => {
  const skew = {
    createdAtMs: to - DAY, appVersion: '2.1.1', dev: false,
    events: [ev('app_open', to - 400 * DAY, { cold: true, daysSinceLastOpen: null })],
  };
  const r = byId(computeUsageMetrics(
    { batchesByUid: { u1: [skew] }, latestByUid: { u1: [skew] } }, opts));
  assert.equal(r['usage.accountsSending'].value, 1);
  assert.equal(r['usage.sessionsPerAccountMedian'].value, 1);
  const outside = { ...skew, createdAtMs: from - DAY };
  const r2 = byId(computeUsageMetrics(
    { batchesByUid: { u1: [outside] }, latestByUid: { u1: [outside] } }, opts));
  assert.equal(r2['usage.accountsSending'].value, 0);
});

test('empty input gives null medians, not NaN', () => {
  const r = byId(computeUsageMetrics({ batchesByUid: {}, latestByUid: {} }, opts));
  assert.equal(r['usage.gameLengthMinutesMedian'].value, null);
  assert.equal(r['usage.accountsSending'].value, 0);
});
