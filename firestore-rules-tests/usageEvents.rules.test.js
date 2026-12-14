/**
 * Firestore rules tests for /users/{uid}/events/{batchId}: create-only usage
 * event batches written by the app.
 *
 * The key list in the rule MUST match BATCH_FIELDS in
 * frontend/utils/usageEventBatch.ts. A rule refusal is counted by the client
 * as delivered, so a mismatch would silently lose every batch.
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
const { doc, setDoc, getDoc, deleteDoc, serverTimestamp } = require('firebase/firestore');

let testEnv;

const UID = 'u1';
const ID = 'inst1_1';

function batch(overrides = {}) {
  return {
    schema: 1,
    batchId: ID,
    installId: 'inst1',
    appVersion: '2.1.1',
    profile: 'production',
    platform: 'ios',
    dev: false,
    createdAt: serverTimestamp(),
    events: [{ n: 'app_open', t: Date.now() }],
    ...overrides,
  };
}

function write(data, { as = UID, id = ID } = {}) {
  const db = testEnv.authenticatedContext(as).firestore();
  return setDoc(doc(db, 'users', UID, 'events', id), data);
}

function manyEvents(count) {
  return Array.from({ length: count }, () => ({ n: 'app_open', t: Date.now() }));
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

describe('users/{uid}/events/{batchId}', () => {
  it('allows a valid batch', async () => {
    await assertSucceeds(write(batch()));
  });

  it('denies a second write to the same id', async () => {
    await assertSucceeds(write(batch()));
    await assertFails(write(batch()));
  });

  it('denies read', async () => {
    await assertSucceeds(write(batch()));
    const db = testEnv.authenticatedContext(UID).firestore();
    await assertFails(getDoc(doc(db, 'users', UID, 'events', ID)));
  });

  it('denies delete', async () => {
    await assertSucceeds(write(batch()));
    const db = testEnv.authenticatedContext(UID).firestore();
    await assertFails(deleteDoc(doc(db, 'users', UID, 'events', ID)));
  });

  it('denies another uid', async () => {
    await assertFails(write(batch(), { as: 'u2' }));
  });

  it('denies an extra key', async () => {
    await assertFails(write({ ...batch(), junk: 1 }));
  });

  it('denies a missing key', async () => {
    const { installId, ...rest } = batch();
    await assertFails(write(rest));
  });

  it('denies 201 events', async () => {
    await assertFails(write(batch({ events: manyEvents(201) })));
  });

  it('allows 200 events', async () => {
    await assertSucceeds(write(batch({ events: manyEvents(200) })));
  });

  it('denies 0 events', async () => {
    await assertFails(write(batch({ events: [] })));
  });

  it('denies batchId not matching the doc id', async () => {
    await assertFails(write(batch({ batchId: 'other' })));
  });

  it('denies a client createdAt', async () => {
    await assertFails(write(batch({ createdAt: new Date() })));
  });

  it("denies platform 'windows'", async () => {
    await assertFails(write(batch({ platform: 'windows' })));
  });

  it("denies schema '1' (string)", async () => {
    await assertFails(write(batch({ schema: '1' })));
  });

  it('denies batchId longer than 80 chars', async () => {
    const long = 'x'.repeat(81);
    await assertFails(write(batch({ batchId: long }), { id: long }));
  });
});
