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
    const auth = getAuth(clientApp);
    connectAuthEmulator(auth, 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST, {
      disableWarnings: true,
    });
    const cred = await createUserWithEmailAndPassword(auth, 'gone@example.com', 'password123');
    const uid = cred.user.uid;
    await admin.auth(adminApp).deleteUser(uid);

    let code;
    try {
      await auth.currentUser.reload();
    } catch (err) {
      code = err.code;
    }
    const currentUserIsNull = auth.currentUser === null;
    console.log(`OBSERVED reload code=${code} currentUserIsNull=${currentUserIsNull}`);

    expect(GONE_CODES).toContain(code);
  });
});
