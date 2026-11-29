import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tierFields, DELETE, parseDays } from '../lib/tier.mjs';
import { UsageError } from '../lib/lock.mjs';

test('parseDays reads plain integer strings only', () => {
  assert.equal(parseDays('3'), 3);
  assert.equal(parseDays('-1'), -1);
  assert.equal(parseDays(undefined), undefined);
  for (const bad of ['3x', '2.5', '', ' 3', '1e3']) assert.ok(Number.isNaN(parseDays(bad)), bad);
});

test('trial days above ten years is a usage error', () => {
  const at = new Date('2026-11-29T12:00:00Z');
  assert.throws(() => tierFields('trial', { now: at, days: 3651 }), UsageError);
  assert.doesNotThrow(() => tierFields('trial', { now: at, days: 3650 }));
});

const now = new Date('2026-11-29T12:00:00Z');
const DAY = 86400000;
const E = new Date('2026-01-15T00:00:00Z');

test('DELETE is a unique symbol', () => {
  assert.equal(typeof DELETE, 'symbol');
});

test('free clears trial and proSince', () => {
  assert.deepEqual(tierFields('free', { now }), { tier: 'free', trialEndsAt: DELETE, proSince: DELETE });
});

test('trial 3 ends three days from now', () => {
  assert.deepEqual(tierFields('trial', { now, days: 3 }), {
    tier: 'free',
    trialEndsAt: new Date(now.getTime() + 3 * DAY),
    proSince: DELETE,
  });
});

for (const days of [undefined, 0, -1, 2.5, NaN]) {
  test(`trial with days ${days} is a usage error`, () => {
    assert.throws(() => tierFields('trial', { now, days }), UsageError);
  });
}

test('trial-expired ended a day ago', () => {
  assert.deepEqual(tierFields('trial-expired', { now }), {
    tier: 'free',
    trialEndsAt: new Date(now.getTime() - DAY),
    proSince: DELETE,
  });
});

test('pro with no existing proSince sets it to now and leaves trialEndsAt alone', () => {
  const f = tierFields('pro', { now, existingProSince: null });
  assert.deepEqual(f, { tier: 'pro', proSince: now });
  assert.equal('trialEndsAt' in f, false);
});

test('pro keeps an existing proSince', () => {
  assert.deepEqual(tierFields('pro', { now, existingProSince: E }), { tier: 'pro', proSince: E });
});

test('lapsed with no existing proSince sets it to now and a past trial', () => {
  assert.deepEqual(tierFields('lapsed', { now }), {
    tier: 'free',
    proSince: now,
    trialEndsAt: new Date(now.getTime() - DAY),
  });
});

test('lapsed keeps an existing proSince', () => {
  assert.deepEqual(tierFields('lapsed', { now, existingProSince: E }), {
    tier: 'free',
    proSince: E,
    trialEndsAt: new Date(now.getTime() - DAY),
  });
});

test('unknown state is a usage error', () => {
  assert.throws(() => tierFields('gold', { now }), UsageError);
});
