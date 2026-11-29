import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveQaUid, QaLockError, QA_EMAIL, QA_PROJECT, assertNoEmulatorEnv } from '../lib/lock.mjs';

for (const v of ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST']) {
  test(`refuses when ${v} is set (Auth and Firestore could reach different backends)`, () => {
    assert.throws(() => assertNoEmulatorEnv({ [v]: '127.0.0.1:9099' }), QaLockError);
  });
}

test('accepts an env with no emulator hosts', () => {
  assert.doesNotThrow(() => assertNoEmulatorEnv({ PATH: 'x' }));
});

const fakeAuth = (impl) => {
  const calls = [];
  return {
    calls,
    async getUserByEmail(email) {
      calls.push(email);
      return impl(email);
    },
  };
};

test('constants are the QA account and prod project', () => {
  assert.equal(QA_EMAIL, 'cashcageapp@gmail.com');
  assert.equal(QA_PROJECT, 'cashcage-app');
});

test('returns the uid for the QA email on cashcage-app', async () => {
  const auth = fakeAuth(() => ({ uid: 'u1', email: 'cashcageapp@gmail.com' }));
  assert.equal(await resolveQaUid(auth, 'cashcage-app'), 'u1');
  assert.deepEqual(auth.calls, ['cashcageapp@gmail.com']);
});

test('refuses a project other than cashcage-app without calling auth (guards a future getAdmin change)', async () => {
  const auth = fakeAuth(() => ({ uid: 'u1', email: 'cashcageapp@gmail.com' }));
  await assert.rejects(resolveQaUid(auth, 'other-project'), QaLockError);
  assert.equal(auth.calls.length, 0);
});

test('refuses when the returned user has a different email', async () => {
  const auth = fakeAuth(() => ({ uid: 'u2', email: 'CashCageApp@gmail.com' }));
  await assert.rejects(resolveQaUid(auth, 'cashcage-app'), QaLockError);
});

test('refuses when the lookup throws', async () => {
  const auth = fakeAuth(() => {
    throw new Error('auth/user-not-found');
  });
  await assert.rejects(resolveQaUid(auth, 'cashcage-app'), QaLockError);
});

test('refuses when the returned user has no uid', async () => {
  const auth = fakeAuth(() => ({ uid: '', email: 'cashcageapp@gmail.com' }));
  await assert.rejects(resolveQaUid(auth, 'cashcage-app'), QaLockError);
});
