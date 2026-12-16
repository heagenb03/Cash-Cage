/**
 * Pins the public minimum-version doc: anyone may get /config/app (the gate reads
 * it before sign-in); nobody may list /config or write it from a client.
 *
 * Run with `npm run test:config` in this directory (needs JDK 21+).
 */
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, getDocs, collection, updateDoc, deleteDoc } = require('firebase/firestore');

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
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'config', 'app'), { minVersion: '2.1.1' });
  });
});

describe('config/app minimum-version doc', () => {
  it('lets an unauthenticated client get it', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(db, 'config', 'app')));
  });

  it('denies listing /config', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDocs(collection(db, 'config')));
  });

  it('denies create, update and delete for an authed user', async () => {
    const db = testEnv.authenticatedContext('u1').firestore();
    await assertFails(setDoc(doc(db, 'config', 'other'), { minVersion: '9.0.0' }));
    await assertFails(setDoc(doc(db, 'config', 'app'), { minVersion: '9.0.0' }));
    await assertFails(updateDoc(doc(db, 'config', 'app'), { minVersion: '9.0.0' }));
    await assertFails(deleteDoc(doc(db, 'config', 'app')));
  });
});
