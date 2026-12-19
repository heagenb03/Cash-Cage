/**
 * Orchestration test for deleteAccount (no emulator). Runs against the compiled
 * functions/lib/accountDeletion.js.
 */
const test = require('node:test');
const assert = require('node:assert');
const { deleteAccount, deleteAuthUserTolerant } = require('../functions/lib/accountDeletion');

const STEP_NAMES = ['writeMarker', 'cancelRevenueCat', 'deleteShares', 'deleteUserTree', 'deleteAuthUser'];

function makeSteps(failAt, removeFails = false) {
  const calls = [];
  const logged = [];
  const failure = new Error(`boom-${failAt}`);
  const steps = {
    removeMarker: async () => {
      calls.push('removeMarker');
      if (removeFails) throw new Error('remove-boom');
    },
    logError: (msg, err) => logged.push([msg, err]),
  };
  for (const name of STEP_NAMES) {
    steps[name] = async () => {
      calls.push(name);
      if (name === failAt) throw failure;
    };
  }
  return { steps, calls, logged, failure };
}

test('success runs the five steps in order and keeps the marker', async () => {
  const { steps, calls } = makeSteps(null);
  await deleteAccount(steps);
  assert.deepStrictEqual(calls, STEP_NAMES);
});

for (const failAt of STEP_NAMES) {
  test(`${failAt} throwing removes the marker, stops, and rethrows the original`, async () => {
    const { steps, calls, logged, failure } = makeSteps(failAt);
    await assert.rejects(deleteAccount(steps), err => err === failure);
    const idx = STEP_NAMES.indexOf(failAt);
    assert.deepStrictEqual(calls, [...STEP_NAMES.slice(0, idx + 1), 'removeMarker']);
    assert.strictEqual(logged.length, 0);
  });
}

test('removeMarker also throwing: original rethrown, logError once', async () => {
  const { steps, calls, logged, failure } = makeSteps('deleteUserTree', true);
  await assert.rejects(deleteAccount(steps), err => err === failure);
  assert.strictEqual(calls.filter(c => c === 'removeMarker').length, 1);
  assert.strictEqual(logged.length, 1);
});

test('deleteAuthUserTolerant: auth/user-not-found is success', async () => {
  await deleteAuthUserTolerant(async () => {
    throw Object.assign(new Error('gone'), { code: 'auth/user-not-found' });
  });
});

test('deleteAuthUserTolerant: another auth error still throws', async () => {
  const boom = Object.assign(new Error('nope'), { code: 'auth/internal-error' });
  await assert.rejects(deleteAuthUserTolerant(async () => { throw boom; }), err => err === boom);
});

test('repeat delete: user-not-found via deleteAccount keeps the marker', async () => {
  const { steps, calls } = makeSteps(null);
  steps.deleteAuthUser = () => deleteAuthUserTolerant(async () => {
    throw Object.assign(new Error('gone'), { code: 'auth/user-not-found' });
  });
  await deleteAccount(steps);
  assert.ok(!calls.includes('removeMarker'));
});

test('non-tolerated auth error via deleteAccount removes the marker', async () => {
  const { steps, calls } = makeSteps(null);
  const boom = Object.assign(new Error('nope'), { code: 'auth/internal-error' });
  steps.deleteAuthUser = () => deleteAuthUserTolerant(async () => { throw boom; });
  await assert.rejects(deleteAccount(steps), err => err === boom);
  assert.ok(calls.includes('removeMarker'));
});
