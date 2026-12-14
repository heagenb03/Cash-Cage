import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOverrides, checkTarget, maskEmail, planRun, WINDOW } from '../lib/probeTargets.mjs';

const t = (iso) => Date.parse(iso);
const probe = (over = {}) => ({
  uid: 'abcd1234',
  email: 'i219probe1@example.com',
  emailVerified: false,
  providerIds: ['password'],
  createdMs: t('2026-11-17T13:05:00Z'),
  lastSignInMs: t('2026-11-17T13:07:00Z'),
  ...over,
});
const none = new Set();

test('window is 2026-11-17 to 2026-11-20 UTC', () => {
  assert.equal(WINDOW.start, t('2026-11-17T00:00:00Z'));
  assert.equal(WINDOW.end, t('2026-11-20T00:00:00Z'));
});

test('accepts a password-only unverified account used only on its creation day', () => {
  assert.deepEqual(checkTarget(probe(), none), { ok: true });
});

test('accepts an account that never signed in', () => {
  assert.deepEqual(checkTarget(probe({ lastSignInMs: null }), none), { ok: true });
});

test('refuses a verified account (the real 11-18 password signup)', () => {
  assert.deepEqual(checkTarget(probe({ emailVerified: true }), none), { ok: false, reason: 'verified' });
});

test('refuses Google and mixed-provider accounts', () => {
  assert.deepEqual(checkTarget(probe({ providerIds: ['google.com'] }), none), { ok: false, reason: 'not-password-only' });
  assert.deepEqual(checkTarget(probe({ providerIds: ['google.com', 'password'] }), none), { ok: false, reason: 'not-password-only' });
});

test('refuses accounts created outside the window', () => {
  const before = t('2026-11-16T23:59:59Z');
  const after = t('2026-11-20T00:00:00Z');
  assert.deepEqual(checkTarget(probe({ createdMs: before, lastSignInMs: before }), none), { ok: false, reason: 'outside-window' });
  assert.deepEqual(checkTarget(probe({ createdMs: after, lastSignInMs: after }), none), { ok: false, reason: 'outside-window' });
});

test('refuses an account used after its creation day', () => {
  assert.deepEqual(checkTarget(probe({ lastSignInMs: t('2026-11-18T00:00:01Z') }), none), { ok: false, reason: 'used-after-day-one' });
});

test('refuses a protected email in any case', () => {
  const prot = new Set(['i219probe1@example.com']);
  assert.deepEqual(checkTarget(probe({ email: 'I219Probe1@Example.com' }), prot), { ok: false, reason: 'protected' });
});

test('masks an email to two characters and the domain', () => {
  assert.equal(maskEmail('qa3042probe@example.com'), 'qa***@example.com');
});

test('planRun refuses write unless every target is ok and the count is expected', () => {
  const ok57 = Array.from({ length: 57 }, (_, i) => ({ uid: 'u' + i, ok: true }));
  const oneBad = [...ok57.slice(1), { uid: 'x', ok: false }];
  assert.equal(planRun(oneBad, 57, true).allowed, false);
  assert.equal(planRun(ok57, null, true).allowed, false);
  assert.equal(planRun(ok57, 56, true).allowed, false);
  assert.equal(planRun(ok57, 57, true).allowed, true);
});

test('planRun always allows a dry run', () => {
  assert.equal(planRun([{ uid: 'x', ok: false }], null, false).allowed, true);
});

test('applyOverrides marks only the named refused targets ok', () => {
  const results = [
    { uid: 'aaaa1', ok: true },
    { uid: 'bbbb2', ok: false, reason: 'verified' },
    { uid: 'cccc3', ok: false, reason: 'used-after-day-one' },
  ];
  const out = applyOverrides(results, ['bbbb2']);
  assert.deepEqual(out.unknown, []);
  assert.deepEqual(out.results.map((r) => [r.uid, r.ok, !!r.overridden]), [
    ['aaaa1', true, false],
    ['bbbb2', true, true],
    ['cccc3', false, false],
  ]);
});

test('applyOverrides reports an override that names no refused target', () => {
  const out = applyOverrides([{ uid: 'aaaa1', ok: true }], ['aaaa1', 'zzzz9']);
  assert.deepEqual(out.unknown, ['aaaa1', 'zzzz9']);
});

test('applyOverrides never overrides a protected or non-password account', () => {
  const results = [
    { uid: 'prot1', ok: false, reason: 'protected' },
    { uid: 'goog2', ok: false, reason: 'not-password-only' },
  ];
  const out = applyOverrides(results, ['prot1', 'goog2']);
  assert.deepEqual(out.results.map((r) => r.ok), [false, false]);
  assert.deepEqual(out.forbidden, ['prot1', 'goog2']);
});
