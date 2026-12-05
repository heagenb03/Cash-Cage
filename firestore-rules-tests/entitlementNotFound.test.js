/**
 * Proves the webhook's NOT_FOUND branch catches the error the real Admin SDK throws.
 *
 * isFirestoreNotFound() is unit-tested on hand-built { code: 5 } / { code: 'not-found' }
 * objects; this test updates a document that does not exist through firebase-admin
 * against the Firestore emulator and feeds the caught error to the compiled helper
 * (functions/lib/entitlement.js, built by the pretest hook). FIRESTORE_EMULATOR_HOST
 * is set by `firebase emulators:exec`. Run: npm run test:notfound
 */
const admin = require('firebase-admin');
const { isFirestoreNotFound } = require('../functions/lib/entitlement');

describe('isFirestoreNotFound against the real Admin SDK error', () => {
  let app;

  beforeAll(() => {
    if (!process.env.FIRESTORE_EMULATOR_HOST) {
      throw new Error('FIRESTORE_EMULATOR_HOST is not set; run via firebase emulators:exec');
    }
    app = admin.initializeApp({ projectId: 'demo-cashcage' }, 'notfound-test');
  });

  afterAll(async () => {
    await app.delete();
  });

  jest.setTimeout(60000);

  it('matches update() on a missing user doc', async () => {
    let caught;
    try {
      await admin.firestore(app).doc('users/nope-xyz').update({ tier: 'pro' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    // Recorded so the shape stays visible in the run output.
    console.log(`caught code=${JSON.stringify(caught.code)} message=${caught.message}`);
    expect(isFirestoreNotFound(caught)).toBe(true);
  });
});
