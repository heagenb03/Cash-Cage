import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveQaUid, QaLockError, QA_ACCOUNTS, QA_PROJECT, assertNoEmulatorEnv } from '../lib/lock.mjs';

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

test('QA_ACCOUNTS is frozen with exactly main, signup1 and sandbox', () => {
  assert.deepEqual({ ...QA_ACCOUNTS }, {
    main: 'cashcageapp@gmail.com',
    signup1: 'cashcageapp+signup1@gmail.com',
    sandbox: 'bellheagen@outlook.com',
  });
  assert.ok(Object.isFrozen(QA_ACCOUNTS));
  assert.equal(QA_PROJECT, 'cashcage-app');
});

for (const [account, email, uid] of [
  ['main', 'cashcageapp@gmail.com', 'u1'],
  ['signup1', 'cashcageapp+signup1@gmail.com', 'u2'],
]) {
  test(`${account} resolves the uid for ${email}`, async () => {
    const auth = fakeAuth(() => ({ uid, email }));
    assert.equal(await resolveQaUid(auth, 'cashcage-app', account), uid);
    assert.deepEqual(auth.calls, [email]);
  });
}

for (const bad of ['other', 'Main', '', undefined, 'toString', '__proto__', 'constructor']) {
  test(`refuses account ${JSON.stringify(bad)} without calling auth`, async () => {
    const auth = fakeAuth(() => ({ uid: 'u1', email: 'cashcageapp@gmail.com' }));
    await assert.rejects(resolveQaUid(auth, 'cashcage-app', bad), QaLockError);
    assert.equal(auth.calls.length, 0);
  });
}

test('signup1 refuses when Auth returns main (or a case variant)', async () => {
  for (const email of ['cashcageapp@gmail.com', 'CashCageApp+Signup1@gmail.com']) {
    const auth = fakeAuth(() => ({ uid: 'u9', email }));
    await assert.rejects(resolveQaUid(auth, 'cashcage-app', 'signup1'), QaLockError);
  }
});

test('refuses a project other than cashcage-app without calling auth (guards a future getAdmin change)', async () => {
  const auth = fakeAuth(() => ({ uid: 'u1', email: 'cashcageapp@gmail.com' }));
  await assert.rejects(resolveQaUid(auth, 'other-project', 'main'), QaLockError);
  assert.equal(auth.calls.length, 0);
});

test('refuses when the returned user has a different email', async () => {
  const auth = fakeAuth(() => ({ uid: 'u2', email: 'CashCageApp@gmail.com' }));
  await assert.rejects(resolveQaUid(auth, 'cashcage-app', 'main'), QaLockError);
});

test('refuses when the lookup throws', async () => {
  const auth = fakeAuth(() => {
    throw new Error('auth/user-not-found');
  });
  await assert.rejects(resolveQaUid(auth, 'cashcage-app', 'main'), QaLockError);
});

test('refuses when the returned user has no uid', async () => {
  const auth = fakeAuth(() => ({ uid: '', email: 'cashcageapp@gmail.com' }));
  await assert.rejects(resolveQaUid(auth, 'cashcage-app', 'main'), QaLockError);
});

for (const email of [' cashcageapp@gmail.com', 'cashcageapp@gmail.com\n']) {
  test(`refuses an Auth email with surrounding whitespace (${JSON.stringify(email)})`, async () => {
    await assert.rejects(
      resolveQaUid(fakeAuth(() => ({ uid: 'u1', email })), 'cashcage-app', 'main'),
      QaLockError,
    );
  });
}
