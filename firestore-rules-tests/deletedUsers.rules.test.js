/**
 * Firestore rules tests for the account-deletion marker: with /deletedUsers/{uid}
 * present, clients cannot create or update anything under /users/{uid}/** or on
 * their /sharedGames; reads and deletes still work. Clients cannot touch the
 * marker itself.
 *
 * Run with `npm run test:deletion` in this directory (needs JDK 21+).
 */
const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const admin = require('firebase-admin');
const {
  writeDeletionMarker,
  removeDeletionMarker,
  DELETION_MARKER_TTL_MS,
} = require('../functions/lib/accountDeletion');
const {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} = require('firebase/firestore');

let testEnv;

const U = 'uid-u';
const V = 'uid-v';
const SHARE_ID = 'A'.repeat(20);
const DAY = 24 * 60 * 60 * 1000;

function userDoc() {
  return { tier: 'free', trialEndsAt: new Date(Date.now() + 30 * DAY) };
}
function gameDoc() {
  return { id: 'g1', name: 'N', status: 'active', players: [] };
}
function eventBatch() {
  return {
    schema: 1,
    batchId: 'b1',
    installId: 'inst1',
    appVersion: '2.1.1',
    profile: 'production',
    platform: 'ios',
    dev: false,
    createdAt: serverTimestamp(),
    events: [{ n: 'app_open', t: Date.now() }],
  };
}
function snapshot() {
  return {
    gameName: 'Friday Night',
    date: new Date(),
    currency: 'USD',
    settlementMode: 'optimal',
    totalPot: 200,
    balances: [
      { playerId: 'p1', playerName: 'Ada', totalBuyins: 100, totalCashouts: 140, netBalance: 40 },
    ],
    settlements: [{ from: 'Bob', to: 'Ada', amount: 40 }],
    payments: { Ada: { method: 'venmo', handle: 'ada-l' } },
  };
}
function sharedGame() {
  return {
    ownerUid: U,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 30 * DAY),
    schema: 1,
    snapshot: snapshot(),
  };
}

const db = () => testEnv.authenticatedContext(U).firestore();

/** Seed existing docs (for update/delete cases) past the rules. */
async function seedExisting() {
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'users', U), userDoc());
    await setDoc(doc(d, 'users', U, 'games', 'g1'), gameDoc());
    await setDoc(doc(d, 'users', U, 'savedPlayers', 'list'), { players: [] });
    await setDoc(doc(d, 'sharedGames', SHARE_ID), sharedGame());
  });
}
async function mark(uid) {
  await testEnv.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'deletedUsers', uid), {
      deletedAt: new Date(),
      expiresAt: new Date(Date.now() + DAY),
    });
  });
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
});

describe('creates (no existing docs)', () => {
  it('with marker: every create is refused', async () => {
    await mark(U);
    await assertFails(setDoc(doc(db(), 'users', U), userDoc()));
    await assertFails(setDoc(doc(db(), 'users', U, 'games', 'g1'), gameDoc()));
    await assertFails(setDoc(doc(db(), 'users', U, 'events', 'b1'), eventBatch()));
    await assertFails(setDoc(doc(db(), 'users', U, 'savedPlayers', 'list'), { players: [] }));
    await assertFails(setDoc(doc(db(), 'sharedGames', SHARE_ID), sharedGame()));
  });

  it('without marker: the same creates succeed', async () => {
    await assertSucceeds(setDoc(doc(db(), 'users', U), userDoc()));
    await assertSucceeds(setDoc(doc(db(), 'users', U, 'games', 'g1'), gameDoc()));
    await assertSucceeds(setDoc(doc(db(), 'users', U, 'events', 'b1'), eventBatch()));
    await assertSucceeds(setDoc(doc(db(), 'users', U, 'savedPlayers', 'list'), { players: [] }));
    await assertSucceeds(setDoc(doc(db(), 'sharedGames', SHARE_ID), sharedGame()));
  });

  it("another uid's marker does not block U", async () => {
    await mark(V);
    await assertSucceeds(setDoc(doc(db(), 'users', U), userDoc()));
    await assertSucceeds(setDoc(doc(db(), 'users', U, 'games', 'g1'), gameDoc()));
    await assertSucceeds(setDoc(doc(db(), 'users', U, 'events', 'b1'), eventBatch()));
    await assertSucceeds(setDoc(doc(db(), 'users', U, 'savedPlayers', 'list'), { players: [] }));
    await assertSucceeds(setDoc(doc(db(), 'sharedGames', SHARE_ID), sharedGame()));
  });
});

describe('updates (docs seeded)', () => {
  beforeEach(seedExisting);

  it('with marker: every update is refused', async () => {
    await mark(U);
    await assertFails(updateDoc(doc(db(), 'users', U), { totalGamesPlayed: 1 }));
    await assertFails(updateDoc(doc(db(), 'users', U, 'games', 'g1'), { name: 'M' }));
    await assertFails(setDoc(doc(db(), 'users', U, 'savedPlayers', 'list'), { players: [] }));
    await assertFails(updateDoc(doc(db(), 'sharedGames', SHARE_ID), { schema: 1 }));
  });

  it('without marker: the same updates succeed', async () => {
    await assertSucceeds(updateDoc(doc(db(), 'users', U), { totalGamesPlayed: 1 }));
    await assertSucceeds(updateDoc(doc(db(), 'users', U, 'games', 'g1'), { name: 'M' }));
    await assertSucceeds(setDoc(doc(db(), 'users', U, 'savedPlayers', 'list'), { players: [] }));
    await assertSucceeds(updateDoc(doc(db(), 'sharedGames', SHARE_ID), { schema: 1 }));
  });

  it("another uid's marker does not block U", async () => {
    await mark(V);
    await assertSucceeds(updateDoc(doc(db(), 'users', U), { totalGamesPlayed: 1 }));
    await assertSucceeds(updateDoc(doc(db(), 'sharedGames', SHARE_ID), { schema: 1 }));
  });

  it('with marker: reads and deletes still work', async () => {
    await mark(U);
    await assertSucceeds(getDoc(doc(db(), 'users', U)));
    await assertSucceeds(deleteDoc(doc(db(), 'users', U, 'games', 'g1')));
    await assertSucceeds(deleteDoc(doc(db(), 'users', U, 'savedPlayers', 'list')));
    await assertSucceeds(deleteDoc(doc(db(), 'sharedGames', SHARE_ID)));
  });
});

describe('/deletedUsers is closed to clients', () => {
  it('get and set both fail', async () => {
    await mark(U);
    await assertFails(getDoc(doc(db(), 'deletedUsers', U)));
    await assertFails(setDoc(doc(db(), 'deletedUsers', U), { at: new Date() }));
    await assertFails(setDoc(doc(db(), 'deletedUsers', 'fresh'), { at: new Date() }));
  });
});

describe('writeDeletionMarker / removeDeletionMarker (Admin SDK)', () => {
  let adminApp;

  beforeAll(() => {
    adminApp = admin.initializeApp({ projectId: 'demo-cashcage' }, 'deletion-helpers');
  });

  afterAll(async () => {
    await adminApp.delete();
  });

  const adminDb = () => adminApp.firestore();

  it('writes exactly deletedAt and expiresAt = now + 24h', async () => {
    const now = new Date('2026-12-19T12:00:00Z');
    await writeDeletionMarker(adminDb(), U, now, () => admin.firestore.FieldValue.serverTimestamp());
    const snap = await adminDb().doc(`deletedUsers/${U}`).get();
    expect(snap.exists).toBe(true);
    const data = snap.data();
    expect(Object.keys(data).sort()).toEqual(['deletedAt', 'expiresAt']);
    expect(DELETION_MARKER_TTL_MS).toBe(DAY);
    expect(data.expiresAt.toMillis()).toBe(now.getTime() + 86400000);
    expect(data.deletedAt.toMillis()).toBeGreaterThan(0);
  });

  it('removeDeletionMarker leaves no doc', async () => {
    await writeDeletionMarker(adminDb(), U, new Date(), () => admin.firestore.FieldValue.serverTimestamp());
    await removeDeletionMarker(adminDb(), U);
    const snap = await adminDb().doc(`deletedUsers/${U}`).get();
    expect(snap.exists).toBe(false);
  });

  it('a marker written by the helper blocks a client create of users/U', async () => {
    await writeDeletionMarker(adminDb(), U, new Date(), () => admin.firestore.FieldValue.serverTimestamp());
    await assertFails(setDoc(doc(db(), 'users', U), userDoc()));
  });
});
