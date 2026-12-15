/** Pure usage-event report. No I/O. Times are epoch milliseconds (numbers). */

const DAY_MS = 86_400_000;
const PAYWALL = {
  paywall_shown: 'shown',
  paywall_purchased: 'purchased',
  paywall_restored: 'restored',
  paywall_dismissed: 'dismissed',
};

export function median(nums) {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const LIFECYCLE = new Set(['app_open', 'app_background']);

const live = (batches) => (batches ?? []).filter((b) => b && b.dev !== true);

/**
 * batchesByUid[uid]: batches {createdAtMs, appVersion, dev, events:[{n,t,p}]} with createdAt in [from, to].
 * latestByUid[uid]: that account's two newest batches, any window.
 * from/to: epoch ms. Dev batches are dropped; batches are windowed by createdAt, never by event t.
 */
export function computeUsageMetrics(input, { from, to, quietDays = 14 }) {
  const win = { from: new Date(from).toISOString().slice(0, 10), to: new Date(to).toISOString().slice(0, 10) };
  const metric = (id, value, extra = {}) => ({ id, value, window: win, def: 1, source: 'firestore', ...extra });

  const accounts = [];
  for (const [uid, all] of Object.entries(input.batchesByUid ?? {})) {
    const batches = live(all)
      .filter((b) => b.createdAtMs >= from && b.createdAtMs <= to)
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
    if (batches.length === 0) continue;
    accounts.push({ uid, batches, events: batches.flatMap((b) => b.events ?? []) });
  }

  const byAppVersion = {};
  for (const { batches } of accounts) {
    const v = batches[batches.length - 1].appVersion || 'unknown';
    byAppVersion[v] = (byAppVersion[v] ?? 0) + 1;
  }

  const perName = {};
  for (const { events } of accounts) {
    const counts = {};
    for (const e of events) counts[e.n] = (counts[e.n] ?? 0) + 1;
    for (const [n, c] of Object.entries(counts)) (perName[n] ??= []).push(c);
  }
  const feature = {};
  for (const [n, counts] of Object.entries(perName)) {
    feature[n] = { accounts: counts.length, medianPerAccount: median(counts) };
  }

  // The app logs app_background and then flushes, so a batch nearly always ends with it: the
  // last event that says what the account did is the latest non-lifecycle one, newest batch
  // first (event t can be skewed across batches), then t, ties to the later event in the batch.
  // An account with only lifecycle events in its fetched batches counts as opened_only.
  const lastEvent = {};
  let quiet = 0;
  for (const all of Object.values(input.latestByUid ?? {})) {
    const newestFirst = live(all).sort((a, b) => b.createdAtMs - a.createdAtMs);
    const newest = newestFirst[0];
    if (!newest || !(to - newest.createdAtMs > quietDays * DAY_MS)) continue;
    if (!newestFirst.some((b) => (b.events ?? []).length > 0)) continue;
    let last = null;
    for (const b of newestFirst) {
      for (const e of b.events ?? []) {
        if (LIFECYCLE.has(e.n)) continue;
        if (last === null || e.t >= last.t) last = e;
      }
      if (last) break;
    }
    quiet += 1;
    const key = last ? last.n : 'opened_only';
    lastEvent[key] = (lastEvent[key] ?? 0) + 1;
  }

  const lengths = [];
  const sessions = [];
  const signupToFirst = [];
  const paywall = {};
  for (const { events } of accounts) {
    sessions.push(events.filter((e) => e.n === 'app_open').length);
    let signupT = null;
    for (const e of events) {
      if (e.n === 'signup_completed' && (signupT === null || e.t < signupT)) signupT = e.t;
    }
    let firstCompleted = null;
    for (const e of events) {
      if (e.n === 'game_completed') {
        if (e.p?.reopened !== true && Number.isFinite(e.p?.durationMinutes)) lengths.push(e.p.durationMinutes);
        if (signupT !== null && e.t > signupT && (firstCompleted === null || e.t < firstCompleted)) firstCompleted = e.t;
      }
      const slot = PAYWALL[e.n];
      if (slot) {
        const trig = typeof e.p?.trigger === 'string' && e.p.trigger ? e.p.trigger : 'unknown';
        const row = (paywall[trig] ??= { shown: 0, purchased: 0, restored: 0, dismissed: 0 });
        row[slot] += 1;
      }
    }
    if (signupT !== null && firstCompleted !== null) signupToFirst.push((firstCompleted - signupT) / DAY_MS);
  }

  return [
    metric('usage.accountsSending', accounts.length, { breakdown: { byAppVersion } }),
    metric('usage.feature', accounts.length, { breakdown: feature }),
    metric('usage.lastEventBeforeQuiet', quiet, { breakdown: lastEvent }),
    metric('usage.gameLengthMinutesMedian', median(lengths)),
    metric('usage.sessionsPerAccountMedian', median(sessions)),
    metric('usage.signupToFirstCompletedDaysMedian', median(signupToFirst)),
    metric('usage.paywall', Object.keys(paywall).length, { breakdown: paywall }),
  ];
}
