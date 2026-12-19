/**
 * Pins what a second signed-in device sees after the account is deleted server-side.
 *
 * isAccountGone() (frontend/services/firebaseService.ts) calls user.reload() and treats
 * auth/user-not-found / auth/user-token-expired as "gone". This test signs a client SDK
 * user in on the Auth emulator, deletes the user with the Admin SDK, then records the
 * code reload() throws and whether auth.currentUser is still set afterwards.
 * Needs the Auth emulator (FIREBASE_AUTH_EMULATOR_HOST), so it is excluded from the
 * firestore-only `npm test` and run via: npm run test:reload
 */
const admin = require('firebase-admin');
const { initializeApp, deleteApp } = require('firebase/app');
const {
  getAuth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
} = require('firebase/auth');

// Mirrors the gone-code set in isAccountGone (frontend/services/firebaseService.ts); keep the two in step.
const GONE_CODES = ['auth/user-not-found', 'auth/user-token-expired'];

describe('client reload() after admin deleteUser', () => {
  let adminApp;
  let clientApp;

  beforeAll(() => {
    adminApp = admin.initializeApp({ projectId: 'demo-cashcage' }, 'reload-admin');
    clientApp = initializeApp({ apiKey: 'fake', projectId: 'demo-cashcage' }, 'reload-client');
  });

  afterAll(async () => {
    await deleteApp(clientApp);
    await adminApp.delete();
  });

  it('throws a code isAccountGone counts as gone', async () => {
    const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    if (!host) {
      throw new Error('FIREBASE_AUTH_EMULATOR_HOST is unset: run via npm run test:reload');
    }
    const auth = getAuth(clientApp);
    connectAuthEmulator(auth, 'http://' + host, { disableWarnings: true });
    const cred = await createUserWithEmailAndPassword(
      auth,
      `gone-${Date.now()}@example.com`,
      'password123',
    );
    await admin.auth(adminApp).deleteUser(cred.user.uid);

    let code;
    let threw = false;
    try {
      await auth.currentUser.reload();
    } catch (err) {
      threw = true;
      code = err.code;
    }
    if (!threw) throw new Error('reload() did not throw');

    expect(GONE_CODES).toContain(code);
    // The SDK signs the user out by itself; Task 4 must purge by the uid captured earlier.
    expect(auth.currentUser).toBeNull();
  });
});
