/**
 * Firestore rules tests for the /users/{uid} create rule: tier must be "free"
 * and trialEndsAt is capped at 37 days out (30-day trial + 7 days of device
 * clock skew; a 2.1.0 client on a clock more than a day fast was rejected at 31).
 *
 * Run with `npm test` in this directory (needs JDK 21+).
 */
const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { doc, setDoc } = require('firebase/firestore');

let testEnv;

const UID = 'new-user-uid';
const DAY = 24 * 60 * 60 * 1000;

function userDoc(overrides = {}) {
  return {
    tier: 'free',
    trialEndsAt: new Date(Date.now() + 30 * DAY),
    ...overrides,
  };
}

function create(data, uid = UID) {
  const db = testEnv.authenticatedContext(UID).firestore();
  return setDoc(doc(db, 'users', uid), data);
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'cashcage-app',
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8'),
    },
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

describe('users/{uid} create', () => {
  it('allows a 30-day trial (current app)', async () => {
    await assertSucceeds(create(userDoc()));
  });

  it('allows a 7-day trial (old app)', async () => {
    await assertSucceeds(create(userDoc({ trialEndsAt: new Date(Date.now() + 7 * DAY) })));
  });

  it('ALLOWS a 30-day trial written by a clock up to 6 days fast', async () => {
    await assertSucceeds(create(userDoc({ trialEndsAt: new Date(Date.now() + 36 * DAY) })));
  });

  it('DENIES a trial longer than the 37-day cap', async () => {
    await assertFails(create(userDoc({ trialEndsAt: new Date(Date.now() + 38 * DAY) })));
  });

  it('DENIES tier "pro"', async () => {
    await assertFails(create(userDoc({ tier: 'pro' })));
  });

  it('DENIES creating another uid\'s document', async () => {
    await assertFails(create(userDoc(), 'someone-else'));
  });
});
