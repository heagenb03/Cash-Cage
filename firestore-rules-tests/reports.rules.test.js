/**
 * Pins that clients can never read or write report records or the daily
 * report counter: only the Admin SDK (submitReport) touches them. No rule
 * matches these paths, so they must stay refused.
 *
 * Run with `npm run test:reports` in this directory (needs JDK 21+).
 */
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc } = require('firebase/firestore');

let testEnv;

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

describe('report storage is server-only', () => {
  const record = { type: 'bug', text: 'x', tier: 'pro', hasScreenshot: false };

  it('denies a client write to users/{uid}/reports', async () => {
    const db = testEnv.authenticatedContext('u1').firestore();
    await assertFails(setDoc(doc(db, 'users', 'u1', 'reports', 'r1'), record));
  });

  it('denies a client read of users/{uid}/reports', async () => {
    const db = testEnv.authenticatedContext('u1').firestore();
    await assertFails(getDoc(doc(db, 'users', 'u1', 'reports', 'r1')));
  });

  it('denies a client write to reportStats', async () => {
    const db = testEnv.authenticatedContext('u1').firestore();
    await assertFails(setDoc(doc(db, 'reportStats', '2026-12-14'), { count: 0 }));
  });

  it('denies a client read of reportStats', async () => {
    const db = testEnv.authenticatedContext('u1').firestore();
    await assertFails(getDoc(doc(db, 'reportStats', '2026-12-14')));
  });
});
