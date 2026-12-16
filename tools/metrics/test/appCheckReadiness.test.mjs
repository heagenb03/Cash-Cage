import test from 'node:test';
import assert from 'node:assert/strict';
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
  const f = (n) => new URL(`./fixtures/appcheck/${n}.json`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const args = parseArgs(['--today', '2026-12-15', '--live-since', '2026-11-20', '--monitoring', f('monitoring'), '--callables', f('callables'), '--lambda', f('lambda'), '--events', f('events')]);
  const ex = { emails: new Set(), patterns: [/@example\.com$/i] };
  const byId = Object.fromEntries(buildMetrics(args, ex).metrics.map((m) => [m.id, m]));
  assert.equal(byId['appcheck.lambda.unverified_7d'].value, 1);
  assert.equal(byId['appcheck.submitReport.ready'].value, 1);
  assert.equal(byId['appcheck.firestore.unverified_7d'].value, 2);
  assert.equal(byId['appcheck.attest.rejections_7d'].value, 0);
  assert.equal(byId['appcheck.attest.network_7d'].value, 1);
});
