/**
 * Pins the per-game `activity` cap on /users/{uid}/games/{gameId}.
 * The app caps the log at 1,000 entries (ACTIVITY_LOG_CAP); the rules allow 2,000.
 *
 * Run with `npm run test:games` in this directory (needs JDK 21+).
 */
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, setDoc } = require('firebase/firestore');

let testEnv;

const U = 'uid-u';

function gameDoc(overrides = {}) {
  return { id: 'g1', name: 'Friday Night', status: 'active', players: [], ...overrides };
}

// The rules only check list size, so entries stay minimal.
function entries(n) {
  return Array.from({ length: n }, () => ({ kind: 'buyin_set' }));
}

function write(data) {
  const db = testEnv.authenticatedContext(U).firestore();
  return setDoc(doc(db, 'users', U, 'games', 'g1'), data);
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-cashcage',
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
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', U), { tier: 'free' });
  });
});

describe('game doc activity', () => {
  it('allows a game with no activity field', async () => {
    await assertSucceeds(write(gameDoc()));
  });

  it('allows an activity list of 2000 entries', async () => {
    await assertSucceeds(write(gameDoc({ activity: entries(2000) })));
  });

  it('denies an activity list of 2001 entries', async () => {
    await assertFails(write(gameDoc({ activity: entries(2001) })));
  });

  it('denies activity that is not a list', async () => {
    await assertFails(write(gameDoc({ activity: 'x' })));
  });
});
