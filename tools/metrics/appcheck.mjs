#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadExclusions, ExclusionsMissingError } from './lib/exclusions.mjs';
import { SERVICES, aggregate, decideReadiness, windowDates } from './lib/appCheckReadiness.mjs';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ANDROID_APP_ID = '1:174064701058:android:90dba995388ff1ab112e9b';
const MONITORING_SERVICES = { 'firestore.googleapis.com': 'firestore', 'identitytoolkit.googleapis.com': 'auth' };

export function parseArgs(argv) {
  const out = { today: undefined, liveSince: null, monitoring: null, callables: null, lambda: null, events: null, maxUnverified: 0 };
  const need = (flag, v) => {
    if (!v) throw new Error(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--today' || a === '--live-since') {
      const v = need(a, argv[++i]);
      if (!DATE_RE.test(v)) throw new Error(`${a} needs a YYYY-MM-DD date`);
      if (a === '--today') out.today = v;
      else out.liveSince = v;
    } else if (a === '--max-unverified') {
      const n = Number(need(a, argv[++i]));
      if (!Number.isInteger(n) || n < 0) throw new Error('--max-unverified needs a non-negative integer');
      out.maxUnverified = n;
    } else if (a === '--monitoring' || a === '--callables' || a === '--lambda' || a === '--events') {
      out[a.slice(2)] = need(a, argv[++i]);
    } else throw new Error(`Unknown argument: ${a}`);
  }
  if (!out.today) throw new Error('--today YYYY-MM-DD is required');
  return out;
}

const day = (v) => {
  const t = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
const readJson = (path, flag) => {
  if (!path) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error(`${flag} file is missing or not valid JSON`);
  }
};

/**
 * Cloud Monitoring timeSeries.list response, or an array of pages (follow nextPageToken) ->
 * [{service, date, verdict, count}]. With a 86400s delta alignment ending at UTC midnight, each point covers
 * [startTime, endTime), so the day is startTime; with only endTime, the day before it.
 */
export function parseMonitoring(raw) {
  if (!raw) return null;
  const rows = [];
  const series = (Array.isArray(raw) ? raw : [raw]).flatMap((pg) => pg.timeSeries ?? []);
  for (const ts of series) {
    const labels = { ...ts.resource?.labels, ...ts.metric?.labels };
    const service = MONITORING_SERVICES[labels.service_id ?? labels.service ?? labels.service_name];
    if (!service) continue;
    if (labels.app_id === ANDROID_APP_ID) continue; // Android is the only exclusion
    // Spec section 7 names the label `security`; `verdict` until the first real pull says which.
    const verdict = labels.security ?? labels.verdict;
    for (const p of ts.points ?? []) {
      const end = Date.parse(p.interval?.endTime);
      const date = day(p.interval?.startTime) ?? (Number.isFinite(end) ? day(end - 86_400_000) : null);
      const count = Number(p.value?.int64Value ?? p.value?.doubleValue ?? 0);
      if (date) rows.push({ service, date, verdict, count });
    }
  }
  return rows;
}

/** gcloud logging read --format=json -> [{date, fn, app, platform}]. */
export function parseCallables(raw) {
  if (!raw) return null;
  return raw
    .map((e) => ({ date: day(e.timestamp), fn: e.jsonPayload?.fn, app: e.jsonPayload?.app, platform: e.jsonPayload?.platform }))
    .filter((r) => r.date && r.fn);
}

/** aws logs get-query-results for `stats count(*) as n by bin(1d) as day, appcheck, platform`. */
export function parseLambda(raw) {
  if (!raw) return null;
  if (raw.status !== undefined && raw.status !== 'Complete') return null;
  return (raw.results ?? [])
    .map((fields) => {
      const o = Object.fromEntries(fields.map((f) => [f.field, f.value]));
      return { date: day(String(o.day ?? '').replace(' ', 'T').replace(/(\.\d+)?$/, 'Z').replace('ZZ', 'Z')), verdict: o.appcheck, platform: o.platform, n: Number(o.n ?? 1) };
    })
    .filter((r) => r.date);
}

/**
 * Flat batches from `firestore.mjs --events-out` ([{dev, profile, platform, createdAtMs, events:[{n,t,p}]}],
 * exclusions already applied per user) -> [{date, class}]. Only production iOS batches count; date is p.failedAt,
 * else the event time, else the batch time. A batch with no profile or platform is an incomplete pull: null
 * (no data), never a skip.
 */
export function parseFailures(raw) {
  if (!raw) return null;
  if (raw.some((b) => b.profile === undefined || b.platform === undefined)) return null;
  const out = [];
  for (const b of raw) {
    if (b.dev !== false || b.profile !== 'production' || b.platform !== 'ios') continue;
    for (const e of b.events ?? []) {
      if (e.n !== 'appcheck_token_failed') continue;
      out.push({ date: day(e.p?.failedAt ?? e.t ?? b.createdAtMs), class: e.p?.class });
    }
  }
  return out;
}

export function buildMetrics(args) {
  const dates = windowDates(args.today);
  const rows = aggregate({
    dates,
    lambda: parseLambda(readJson(args.lambda, '--lambda')),
    callables: parseCallables(readJson(args.callables, '--callables')),
    monitoring: parseMonitoring(readJson(args.monitoring, '--monitoring')),
    failures: parseFailures(readJson(args.events, '--events')),
  });
  const win = { from: dates[0], to: dates[dates.length - 1] };
  const metric = (id, value, extra = {}) => ({ id, value, window: win, def: 1, source: 'appcheck', ...extra });
  const metrics = [];
  for (const service of SERVICES) {
    const days = rows[service].map((d, i) => ({ ...d, ...(d.failed || rows.attest[i].failed ? { failed: true } : { rejections: rows.attest[i].rejections, network: rows.attest[i].network }) }));
    const r = decideReadiness({ service, liveSince: args.liveSince, today: args.today, days }, { maxUnverifiedPerDay: args.maxUnverified });
    metrics.push(metric(`appcheck.${service}.unverified_7d`, r.counts.unverified, { breakdown: r.counts.unverifiedByDay }));
    const sumKey = (k) => rows[service].filter((d) => !d.failed).reduce((a, d) => a + (d[k] ?? 0), 0);
    metrics.push(metric(`appcheck.${service}.verified_7d`, sumKey('verified')));
    metrics.push(metric(`appcheck.${service}.platform_unknown_7d`, sumKey('platformUnknown')));
    metrics.push(metric(`appcheck.${service}.ready`, r.ready ? 1 : 0, { breakdown: { reasons: r.reasons } }));
  }
  const attest = rows.attest.filter((d) => !d.failed);
  const total = (k) => attest.reduce((a, d) => a + d[k], 0);
  const failedAttest = rows.attest.some((d) => d.failed);
  metrics.push(metric('appcheck.attest.rejections_7d', failedAttest ? null : total('rejections'), failedAttest ? { error: 'no data' } : {}));
  metrics.push(metric('appcheck.attest.network_7d', failedAttest ? null : total('network'), failedAttest ? { error: 'no data' } : {}));
  return { metrics };
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(buildMetrics(args), null, 2));
  } catch (err) {
    if (err instanceof ExclusionsMissingError) {
      console.error(err.message);
      process.exit(2);
    }
    console.error(err?.message ?? 'Unknown error');
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
