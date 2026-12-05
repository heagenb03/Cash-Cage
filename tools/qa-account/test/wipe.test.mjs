import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWipe } from '../lib/wipe.mjs';

const step = (name, ran, fail = false) => [
  name,
  async () => {
    ran.push(name);
    if (fail) throw new Error(`${name} broke`);
  },
];

test('runs steps in order and passes when the final check passes', async () => {
  const ran = [];
  await runWipe([step('a', ran), step('b', ran)], { verify: async () => ran.push('verify') });
  assert.deepEqual(ran, ['a', 'b', 'verify']);
});

test('a failing step names itself, says rerun, and stops later steps', async () => {
  const ran = [];
  await assert.rejects(
    runWipe([step('device preflight', ran, true), step('firestore games', ran)], { verify: async () => {} }),
    /wipe failed at device preflight; rerun wipe\. Cause: device preflight broke/,
  );
  assert.deepEqual(ran, ['device preflight']);
});

test('a failing final check fails the wipe', async () => {
  await assert.rejects(
    runWipe([], {
      verify: async () => {
        throw new Error('1 game doc left');
      },
    }),
    /wipe failed at verify; rerun wipe\. Cause: 1 game doc left/,
  );
});

test('wipeUserDocUpdate resets prefs and zeroes the stat counters', async () => {
  const { wipeUserDocUpdate } = await import('../lib/wipe.mjs');
  assert.deepEqual(wipeUserDocUpdate({ delete: () => 'DEL' }), {
    currency: 'USD',
    defaultCashUnit: 'DEL',
    defaultSettlementMode: 'DEL',
    defaultTolerance: 'DEL',
    defaultBuyIn: 'DEL',
    totalGamesPlayed: 0,
    totalMoneyTracked: 0,
    totalPlayersHosted: 0,
    biggestPot: 'DEL',
    sampleOpenedAt: 'DEL',
  });
});

test('withoutDeviceSteps drops only the steps that touch the device', async () => {
  const { withoutDeviceSteps, DEVICE_STEPS } = await import('../lib/wipe.mjs');
  const steps = [['device preflight', () => {}], ['firestore games', () => {}], ['device storage', () => {}]];
  assert.deepEqual(DEVICE_STEPS, ['device preflight', 'device storage']);
  assert.deepEqual(withoutDeviceSteps(steps, true).map(([n]) => n), ['firestore games']);
  assert.equal(withoutDeviceSteps(steps, false), steps);
});
