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
