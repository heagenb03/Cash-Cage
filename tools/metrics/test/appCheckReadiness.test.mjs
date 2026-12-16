import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { decideReadiness, aggregate } from '../lib/appCheckReadiness.mjs';

const mk = (over = {}) => {
  const days = [];
  for (let d = 8; d <= 14; d += 1) {
    days.push({ date: `2026-12-${String(d).padStart(2, '0')}`, unverified: 0, rejections: 0, network: 0 });
  }
  return { service: 'lambda', liveSince: '2026-11-20', today: '2026-12-15', days, ...over };
};

test('ready when all rules hold', () => {
  const r = decideReadiness(mk());
  assert.equal(r.ready, true);
  assert.deepEqual(r.reasons, []);
  assert.equal(r.counts.unverified, 0);
});

test('not ready when live less than 14 days, reason names it', () => {
  const r = decideReadiness(mk({ liveSince: '2026-12-10' }));
  assert.equal(r.ready, false);
  assert.match(r.reasons.join(' '), /live/);
});

test('not ready when liveSince unknown', () => {
  const r = decideReadiness(mk({ liveSince: null }));
  assert.equal(r.ready, false);
  assert.match(r.reasons.join(' '), /live/);
});

test('any rejection in window blocks', () => {
  const input = mk();
  input.days[2].rejections = 1;
  const r = decideReadiness(input);
  assert.equal(r.ready, false);
  assert.match(r.reasons.join(' '), /rejection/);
});

test('network failures never block but are counted', () => {
  const input = mk();
  input.days[0].network = 5;
  const r = decideReadiness(input);
  assert.equal(r.ready, true);
  assert.equal(r.counts.network, 5);
});

test('unverified above threshold on any day blocks; default threshold 0', () => {
  const input = mk();
  input.days[6].unverified = 1;
  assert.equal(decideReadiness(input).ready, false);
  assert.equal(decideReadiness(input, { maxUnverifiedPerDay: 1 }).ready, true);
});

test('failed pull makes not ready with reason no data', () => {
  const input = mk();
  input.days[3] = { date: input.days[3].date, failed: true };
  const r = decideReadiness(input);
  assert.equal(r.ready, false);
  assert.ok(r.reasons.includes('no data'));
});

test('days outside the window are ignored', () => {
  const input = mk();
  input.days.unshift({ date: '2026-12-01', unverified: 9, rejections: 9, network: 0 });
  assert.equal(decideReadiness(input).ready, true);
});

test('aggregate fills zero days and applies platform/dev filters', () => {
  const dates = ['2026-12-13', '2026-12-14'];
  const rows = aggregate({
    dates,
    lambda: [
      { date: '2026-12-13', verdict: 'MISSING', platform: 'ios', n: 2 },
      { date: '2026-12-13', verdict: 'VALID', platform: 'ios', n: 4 },
      { date: '2026-12-13', verdict: 'MISSING', platform: 'android', n: 7 },
    ],
    callables: [
      { date: '2026-12-14', fn: 'submitReport', app: 'NOT_VALID', platform: 'ios' },
      { date: '2026-12-14', fn: 'submitReport', app: 'NOT_VALID', platform: 'android' },
    ],
    monitoring: [{ service: 'firestore', date: '2026-12-14', verdict: 'INVALID', count: 3 }],
    failures: [
      { date: '2026-12-14', class: 'rejection' },
      { date: '2026-12-14', class: 'network' },
    ],
  });
  assert.equal(rows.lambda.find((d) => d.date === '2026-12-13').unverified, 2);
  assert.equal(rows.lambda.find((d) => d.date === '2026-12-14').unverified, 0);
  assert.equal(rows.submitReport.find((d) => d.date === '2026-12-14').unverified, 1);
  assert.equal(rows.deleteUserData.find((d) => d.date === '2026-12-14').unverified, 0);
  assert.equal(rows.firestore.find((d) => d.date === '2026-12-14').unverified, 3);
  assert.equal(rows.attest.find((d) => d.date === '2026-12-14').rejections, 1);
  assert.equal(rows.attest.find((d) => d.date === '2026-12-14').network, 1);
});

test('aggregate marks a service failed when its source is null', () => {
  const rows = aggregate({ dates: ['2026-12-14'], lambda: null, callables: [], monitoring: [], failures: [] });
  assert.equal(rows.lambda[0].failed, true);
  assert.equal(rows.auth[0].failed, true);
  assert.equal(rows.firestore[0].failed, true);
  assert.equal(rows.submitReport[0].failed, undefined);
});

test('appcheck.mjs end to end on fixtures', async () => {
  const { buildMetrics, parseArgs } = await import('../appcheck.mjs');
  const f = (n) => fileURLToPath(new URL(`./fixtures/appcheck/${n}.json`, import.meta.url));
  const args = parseArgs(['--today', '2026-12-15', '--live-since', '2026-11-20', '--monitoring', f('monitoring'), '--callables', f('callables'), '--lambda', f('lambda'), '--events', f('events')]);
  const ex = { emails: new Set(), patterns: [/@example\.com$/i] };
  const byId = Object.fromEntries(buildMetrics(args, ex).metrics.map((m) => [m.id, m]));
  assert.equal(byId['appcheck.lambda.unverified_7d'].value, 1);
  assert.equal(byId['appcheck.submitReport.ready'].value, 1);
  assert.equal(byId['appcheck.firestore.unverified_7d'].value, 2);
  assert.equal(byId['appcheck.attest.rejections_7d'].value, 0);
  assert.equal(byId['appcheck.attest.network_7d'].value, 1);
});

test('lambda query not Complete reads as no data, not zero', async () => {
  const { parseLambda } = await import('../appcheck.mjs');
  for (const status of ['Running', 'Failed', 'Timeout', 'Cancelled', 'Scheduled']) {
    assert.equal(parseLambda({ status, results: [] }), null);
  }
  assert.deepEqual(parseLambda({ status: 'Complete', results: [] }), []);
  const rows = aggregate({ dates: ['2026-12-14'], lambda: parseLambda({ status: 'Failed', results: [] }), callables: [], monitoring: [], failures: [] });
  assert.equal(rows.lambda[0].failed, true);
});

test('monitoring days by startTime, endTime-1d fallback, accepts pages', async () => {
  const { parseMonitoring } = await import('../appcheck.mjs');
  const ts = (interval) => ({ metric: { labels: { verdict: 'INVALID' } }, resource: { labels: { service_id: 'firestore.googleapis.com' } }, points: [{ interval, value: { int64Value: '2' } }] });
  const rows = parseMonitoring([
    { timeSeries: [ts({ startTime: '2026-12-12T00:00:00Z', endTime: '2026-12-13T00:00:00Z' })], nextPageToken: 'x' },
    { timeSeries: [ts({ endTime: '2026-12-14T00:00:00Z' })] },
  ]);
  assert.deepEqual(rows.map((r) => r.date), ['2026-12-12', '2026-12-13']);
});

test('unknown failure class counts as rejection; undated one lands on latest day', () => {
  const dates = ['2026-12-13', '2026-12-14'];
  const rows = aggregate({ dates, lambda: [], callables: [], monitoring: [], failures: [{ date: '2026-12-13', class: 'weird' }, { date: null, class: 'network' }, { date: null, class: undefined }] });
  assert.equal(rows.attest[0].rejections, 1);
  assert.equal(rows.attest[1].network, 1);
  assert.equal(rows.attest[1].rejections, 1);
});

test('unknown platform counts toward unverified AND platform_unknown; android is the only exclusion', () => {
  const rows = aggregate({
    dates: ['2026-12-14'],
    lambda: [
      { date: '2026-12-14', verdict: 'MISSING', platform: undefined, n: 3 },
      { date: '2026-12-14', verdict: 'VALID', platform: 'ios', n: 5 },
      { date: '2026-12-14', verdict: 'MISSING', platform: 'android', n: 9 },
    ],
    callables: [
      { date: '2026-12-14', fn: 'submitReport', app: 'NOT_VALID', platform: 'web' },
      { date: '2026-12-14', fn: 'deleteUserData', app: 'NOT_VALID', platform: undefined },
      { date: '2026-12-14', fn: 'deleteUserData', app: 'NOT_VALID', platform: 'android' },
    ],
    monitoring: [], failures: [],
  });
  assert.equal(rows.lambda[0].unverified, 3);
  assert.equal(rows.lambda[0].platformUnknown, 3);
  assert.equal(rows.lambda[0].verified, 5);
  assert.equal(rows.submitReport[0].platformUnknown, 1);
  assert.equal(rows.submitReport[0].unverified, 1);
  assert.equal(rows.deleteUserData[0].unverified, 1);
  assert.equal(rows.deleteUserData[0].platformUnknown, 1);
  const r = decideReadiness({ service: 'lambda', liveSince: '2026-11-01', today: '2026-12-15', days: rows.lambda.map((d) => ({ ...d, rejections: 0, network: 0 })) });
  assert.equal(r.ready, false);
});

test('unrecognised or undefined verdicts are unverified (fail safe)', async () => {
  const { parseMonitoring } = await import('../appcheck.mjs');
  const rows = aggregate({
    dates: ['2026-12-14'],
    lambda: [{ date: '2026-12-14', verdict: 'WEIRD', platform: 'ios', n: 2 }, { date: '2026-12-14', verdict: undefined, platform: 'ios', n: 1 }],
    callables: [{ date: '2026-12-14', fn: 'submitReport', app: undefined, platform: 'ios' }],
    monitoring: [
      { service: 'firestore', date: '2026-12-14', verdict: undefined, count: 4 },
      { service: 'firestore', date: '2026-12-14', verdict: 'SOMETHING_NEW', count: 1 },
      { service: 'firestore', date: '2026-12-14', verdict: 'VALID', count: 7 },
      { service: 'auth', date: '2026-12-14', verdict: 'VALID', count: 1 },
    ],
    failures: [],
  });
  assert.equal(rows.lambda[0].unverified, 3);
  assert.equal(rows.submitReport[0].unverified, 1);
  assert.equal(rows.firestore[0].unverified, 5);
  assert.equal(rows.firestore[0].verified, 7);
  const ts = (labels) => ({ metric: { labels }, resource: { labels: { service_id: 'firestore.googleapis.com' } }, points: [{ interval: { startTime: '2026-12-12T00:00:00Z' }, value: { int64Value: '2' } }] });
  const parsed = parseMonitoring({ timeSeries: [ts({ security: 'INVALID' }), ts({ verdict: 'VALID' }), ts({}), ts({ security: 'INVALID', app_id: '1:174064701058:android:90dba995388ff1ab112e9b' })] });
  assert.deepEqual(parsed.map((r) => r.verdict), ['INVALID', 'VALID', undefined]);
});

test('toBatch output feeds parseFailures; incomplete batches are no data, not a skip', async () => {
  const { toBatch } = await import('../firestore.mjs');
  const { parseFailures } = await import('../appcheck.mjs');
  const doc = (x) => ({ data: () => x });
  const ev = [{ n: 'appcheck_token_failed', t: 1797000000000, p: { class: 'rejection', failedAt: '2026-12-12T09:00:00Z' } }];
  const base = { createdAt: { toMillis: () => 1797000000000 }, appVersion: '2.1.1', events: ev };
  const batches = [
    toBatch(doc({ ...base, profile: 'production', platform: 'ios', dev: false })),
    toBatch(doc({ ...base, profile: 'development', platform: 'ios', dev: true })),
    toBatch(doc({ ...base, profile: 'production', platform: 'android', dev: false })),
  ];
  assert.deepEqual(parseFailures(batches), [{ date: '2026-12-12', class: 'rejection' }]);
  // A batch carrying neither field (the old toBatch shape) must not read as zero failures.
  assert.equal(parseFailures([toBatch(doc({ ...base, dev: false }))]), null);
  assert.equal(parseFailures([{ dev: false, platform: 'ios', events: ev }]), null);
  assert.equal(parseFailures([{ dev: false, profile: 'production', events: ev }]), null);
});

test('metrics expose platform_unknown_7d, verified_7d and --max-unverified', async () => {
  const { buildMetrics, parseArgs } = await import('../appcheck.mjs');
  assert.equal(parseArgs(['--today', '2026-12-15', '--max-unverified', '2']).maxUnverified, 2);
  const f = (n) => fileURLToPath(new URL(`./fixtures/appcheck/${n}.json`, import.meta.url));
  const args = parseArgs(['--today', '2026-12-15', '--live-since', '2026-11-20', '--monitoring', f('monitoring'), '--callables', f('callables'), '--lambda', f('lambda'), '--events', f('events')]);
  const byId = Object.fromEntries(buildMetrics(args, { emails: new Set(), patterns: [] }).metrics.map((m) => [m.id, m]));
  assert.equal(byId['appcheck.lambda.verified_7d'].value, 4);
  assert.equal(byId['appcheck.lambda.platform_unknown_7d'].value, 0);
  assert.equal(byId['appcheck.firestore.verified_7d'].value, 40);
});

test('firestore.mjs --events-out takes a path', async () => {
  const { parseArgs } = await import('../firestore.mjs');
  assert.equal(parseArgs(['--to', '2026-12-13', '--events-out', 'e.json']).eventsOut, 'e.json');
  assert.throws(() => parseArgs(['--to', '2026-12-13', '--events-out']));
});
