/** Pure App Check readiness logic. No I/O. Dates are YYYY-MM-DD strings. */

export const SERVICES = ['lambda', 'submitReport', 'deleteUserData', 'firestore', 'auth'];
export const UNVERIFIED_MONITORING = new Set(['INVALID', 'MISSING_OUTDATED_CLIENT', 'MISSING_UNKNOWN_ORIGIN']);

const DAY_MS = 86_400_000;
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);

/** The `window` complete days ending the day before `today`. */
export function windowDates(today, window = 7) {
  const out = [];
  for (let i = window; i >= 1; i -= 1) out.push(iso(ms(today) - i * DAY_MS));
  return out;
}

/**
 * Enforce only when: live >= minDaysLive, no rejection-class failures in the window, unverified <= max every day.
 * A day { date, failed: true } means the pull failed: not ready, reason "no data".
 */
export function decideReadiness(input, opts = {}) {
  const { minDaysLive = 14, window = 7, maxUnverifiedPerDay = 0 } = opts;
  const dates = new Set(windowDates(input.today, window));
  const days = (input.days ?? []).filter((d) => dates.has(d.date));
  const reasons = [];

  if (!input.liveSince) {
    reasons.push('2.1.1 live date unknown');
  } else {
    const live = Math.floor((ms(input.today) - ms(input.liveSince)) / DAY_MS);
    if (live < minDaysLive) reasons.push(`2.1.1 live ${live} days, need ${minDaysLive}`);
  }

  const failed = days.some((d) => d.failed) || days.length === 0;
  if (failed) reasons.push('no data');

  const ok = days.filter((d) => !d.failed);
  const sum = (k) => ok.reduce((a, d) => a + (d[k] ?? 0), 0);
  const counts = {
    unverified: sum('unverified'),
    rejections: sum('rejections'),
    network: sum('network'),
    unverifiedByDay: Object.fromEntries(ok.map((d) => [d.date, d.unverified ?? 0])),
  };
  if (counts.rejections > 0) reasons.push(`${counts.rejections} rejection-class failures in the last ${window} days`);
  const bad = ok.filter((d) => (d.unverified ?? 0) > maxUnverifiedPerDay);
  if (bad.length > 0) {
    reasons.push(`unverified above ${maxUnverifiedPerDay}/day on ${bad.map((d) => d.date).join(', ')}`);
  }
  return { service: input.service, ready: reasons.length === 0, reasons, counts };
}

/**
 * Normalised rows in, per-service day rows out. Only platform ios counts toward unverified/verified; a missing or
 * unknown platform is counted in platformUnknown (reported, never blocking); android is dropped. Monitoring rows
 * are already iOS-only by the pull. A null source means its pull failed.
 * lambda: {date, verdict, platform, n}; callables: {date, fn, app, platform};
 * monitoring: {service, date, verdict, count}; failures: {date|null, class} (production iOS, post-exclusion).
 * A failure with an unknown class counts as a rejection, one with no date lands on the latest window day.
 */
export function aggregate({ dates, lambda, callables, monitoring, failures }) {
  const blank = (failed) => dates.map((date) => (failed ? { date, failed: true } : { date, unverified: 0, verified: 0, platformUnknown: 0 }));
  const bump = (rows, date, key, n) => {
    const r = rows.find((x) => x.date === date);
    if (r && !r.failed) r[key] = (r[key] ?? 0) + n;
  };
  const known = (p) => p === 'ios' || p === 'android';
  const out = {};
  out.lambda = blank(lambda === null);
  for (const r of lambda ?? []) {
    const n = r.n ?? 1;
    if (!known(r.platform)) bump(out.lambda, r.date, 'platformUnknown', n);
    else if (r.platform !== 'ios') continue;
    else if (r.verdict === 'MISSING' || r.verdict === 'INVALID') bump(out.lambda, r.date, 'unverified', n);
    else if (r.verdict === 'VALID') bump(out.lambda, r.date, 'verified', n);
  }
  out.submitReport = blank(callables === null);
  out.deleteUserData = blank(callables === null);
  for (const r of callables ?? []) {
    if (!out[r.fn]) continue;
    if (!known(r.platform)) bump(out[r.fn], r.date, 'platformUnknown', 1);
    else if (r.platform !== 'ios') continue;
    else if (r.app === 'NOT_VALID') bump(out[r.fn], r.date, 'unverified', 1);
    else if (r.app === 'VALID') bump(out[r.fn], r.date, 'verified', 1);
  }
  for (const svc of ['firestore', 'auth']) {
    const mine = (monitoring ?? []).filter((r) => r.service === svc);
    out[svc] = blank(monitoring === null || mine.length === 0);
    for (const r of mine) {
      if (UNVERIFIED_MONITORING.has(r.verdict)) bump(out[svc], r.date, 'unverified', r.count ?? 0);
      else if (r.verdict === 'VALID') bump(out[svc], r.date, 'verified', r.count ?? 0);
    }
  }
  out.attest = dates.map((date) => (failures === null ? { date, failed: true } : { date, rejections: 0, network: 0 }));
  for (const f of failures ?? []) {
    const date = f.date ?? dates[dates.length - 1];
    if (f.class === 'network') bump(out.attest, date, 'network', 1);
    else bump(out.attest, date, 'rejections', 1);
  }
  return out;
}
