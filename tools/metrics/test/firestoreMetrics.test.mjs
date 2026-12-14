import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeFirestoreMetrics } from '../lib/firestoreMetrics.mjs';
import { formatOutput, parseArgs } from '../firestore.mjs';

const ts = (iso) => ({ toDate: () => new Date(iso) });
const games = (n, cur) =>
  Array.from({ length: n }, (_, i) => ({
    status: 'completed',
    ...(cur ? { currency: Array.isArray(cur) ? cur[i % cur.length] : cur } : {}),
  }));

const users = [
  { uid: 'u1', createdAt: ts('2026-10-01T10:00:00Z'), tier: 'pro', proSince: ts('2026-11-01T00:00:00Z'),
    proTrigger: 'stat:sharpest', signupSource: 'share', trialEndsAt: ts('2026-10-31T00:00:00Z'),
    sampleOpenedAt: ts('2026-10-02T00:00:00Z') },
  { uid: 'u2', createdAt: ts('2026-05-01T00:00:00Z'), tier: 'free', trialEndsAt: ts('2026-06-01T00:00:00Z') },
  { uid: 'u3', createdAt: ts('2026-11-20T00:00:00Z'), tier: 'free', trialEndsAt: ts('2026-12-01T00:00:00Z') },
  { uid: 'u4', createdAt: ts('2026-04-01T00:00:00Z'), tier: 'free', trialEndsAt: ts('2026-05-01T00:00:00Z') },
  { uid: 'u5', createdAt: ts('2026-12-20T00:00:00Z'), tier: 'free', trialEndsAt: ts('2027-01-19T00:00:00Z') },
  { uid: 'u6', createdAt: ts('2026-12-05T00:00:00Z'), tier: 'free', proSince: null,
    trialEndsAt: ts('2027-01-04T00:00:00Z'), signupSource: 'direct' },
];
const input = {
  users,
  gamesByUid: {
    u1: games(9, ['USD', 'EUR']),
    u2: games(2),
    u3: [{ status: 'active' }],
  },
  savedCountByUid: { u4: 15, u1: 3 },
};
const opts = { to: '2026-12-13', savedCap: 15, newSince: '2026-12-01' };
const byId = (ms) => Object.fromEntries(ms.map((m) => [m.id, m]));

test('counts match the fixture', () => {
  const m = byId(computeFirestoreMetrics(input, opts));
  assert.equal(m['accounts.real'].value, 5);
  assert.deepEqual(m['accounts.real'].breakdown, { createdAtUnknown: 0 });
  assert.equal(m['accounts.new'].value, 1);
  assert.deepEqual(m['accounts.bySignupSource'].breakdown, { direct: 1, share: 1, unknown: 3 });
  assert.equal(m['accounts.bySignupSource'].value, 5);
  assert.equal(m['hosts.completedAny'].value, 2);
  assert.equal(m['hosts.completed2plus'].value, 2);
  assert.equal(m['hosts.completed8plus'].value, 1);
  assert.equal(m['hosts.atSavedCap'].value, 1);
  assert.equal(m['pro.ever'].value, 1);
  assert.equal(m['pro.tierPro'].value, 1);
  assert.deepEqual(m['pro.byTrigger'].breakdown, { 'stat:sharpest': 1 });
  assert.equal(m['trial.active'].value, 1);
  assert.equal(m['sample.opened'].value, 1);
  assert.equal(m['currency.multi'].value, 1);
});

test('every metric has def 1, source firestore and window.to', () => {
  for (const x of computeFirestoreMetrics(input, opts)) {
    assert.equal(x.def, 1);
    assert.equal(x.source, 'firestore');
    assert.equal(x.window.to, opts.to);
  }
});

test('windows: from default null, accounts.new uses newSince', () => {
  const m = byId(computeFirestoreMetrics(input, opts));
  assert.equal(m['accounts.real'].window.from, null);
  assert.equal(m['accounts.new'].window.from, '2026-12-01');
  const f = byId(computeFirestoreMetrics(input, { ...opts, from: '2026-11-01' }));
  assert.equal(f['accounts.real'].value, 2); // u3, u6
  assert.equal(f['accounts.real'].window.from, '2026-11-01');
});

test('accounts.new is null without newSince', () => {
  const m = byId(computeFirestoreMetrics(input, { to: opts.to, savedCap: 15 }));
  assert.equal(m['accounts.new'].value, null);
});

test('missing createdAt counts without from, never new, excluded with from', () => {
  const inp = { users: [{ uid: 'x', tier: 'free' }], gamesByUid: {}, savedCountByUid: {} };
  const a = byId(computeFirestoreMetrics(inp, opts));
  assert.equal(a['accounts.real'].value, 1);
  assert.deepEqual(a['accounts.real'].breakdown, { createdAtUnknown: 1 });
  assert.equal(a['accounts.new'].value, 0);
  const b = byId(computeFirestoreMetrics(inp, { ...opts, from: '2026-01-01' }));
  assert.equal(b['accounts.real'].value, 0);
});

test('date forms and trial boundary', () => {
  const mk = (createdAt, trialEndsAt) => ({
    users: [{ uid: 'x', createdAt, trialEndsAt }], gamesByUid: {}, savedCountByUid: {},
  });
  const t = (inp) => byId(computeFirestoreMetrics(inp, opts))['trial.active'].value;
  assert.equal(t(mk(new Date('2026-10-01'), '2026-12-14T00:00:00Z')), 1);
  assert.equal(t(mk(Date.parse('2026-10-01'), new Date('2026-12-13T23:00:00Z'))), 0); // same day, not strictly after
});

test('formatOutput has no @ in any key or value', () => {
  const out = formatOutput(computeFirestoreMetrics(input, opts), 2, 1);
  assert.equal(out.excludedCount, 2);
  assert.equal(out.exclusionsVersion, 1);
  assert.ok(!/@/.test(JSON.stringify(out)));
});

test('parseArgs', () => {
  assert.deepEqual(parseArgs(['--to', '2026-12-13', '--new-since', '2026-12-01']),
    { to: '2026-12-13', from: undefined, newSince: '2026-12-01', candidates: false, force: false });
  assert.equal(parseArgs(['--candidates', '--force']).force, true);
  assert.throws(() => parseArgs(['--to', 'nope']));
  assert.throws(() => parseArgs([]));
});

test('hosts.atSavedCap ignores Pro accounts', () => {
  const inp = {
    users: [
      { uid: 'a', createdAt: ts('2026-10-01T00:00:00Z'), tier: 'free' },
      { uid: 'b', createdAt: ts('2026-10-01T00:00:00Z'), tier: 'pro' },
    ],
    gamesByUid: {},
    savedCountByUid: { a: 15, b: 20 },
  };
  assert.equal(byId(computeFirestoreMetrics(inp, opts))['hosts.atSavedCap'].value, 1);
});

test('exclusions.list metric carries the version; formatOutput supplies it', () => {
  const out = formatOutput(computeFirestoreMetrics(input, opts), 3, 4);
  const m = byId(out.metrics)['exclusions.list'];
  assert.equal(m.value, 3);
  assert.deepEqual(m.breakdown, { version: 4 });
  assert.equal(m.def, 1);
  assert.equal(m.source, 'firestore');
  assert.equal(m.window.to, opts.to);
  assert.equal(out.excludedCount, 3);
  assert.equal(out.exclusionsVersion, 4);
});

test('parseArgs rejects from after to', () => {
  assert.throws(() => parseArgs(['--to', '2026-01-01', '--from', '2026-02-01']), /from/);
});
