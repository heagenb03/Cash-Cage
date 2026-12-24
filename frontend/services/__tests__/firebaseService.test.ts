// Firebase SDK is initialized at module scope in firebaseService, so every
// firebase entry point must be mocked before the module is imported.
jest.mock('firebase/app', () => ({
  initializeApp: jest.fn(() => ({})),
  getApps: jest.fn(() => []),
}));
jest.mock('firebase/auth', () => ({
  initializeAuth: jest.fn(() => ({})),
  getAuth: jest.fn(() => ({})),
  getReactNativePersistence: jest.fn(() => ({})),
  createUserWithEmailAndPassword: jest.fn(),
  signInWithEmailAndPassword: jest.fn(),
  signInWithCredential: jest.fn(),
  getAdditionalUserInfo: jest.fn(() => null),
  linkWithCredential: jest.fn(),
  signOut: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
  sendEmailVerification: jest.fn(),
  updateProfile: jest.fn(),
  updatePassword: jest.fn(),
  reauthenticateWithCredential: jest.fn(),
  EmailAuthProvider: { credential: jest.fn() },
  deleteUser: jest.fn(),
  GoogleAuthProvider: { credential: jest.fn(() => ({})) },
  OAuthProvider: jest.fn().mockImplementation(() => ({ credential: jest.fn(() => ({})) })),
}));
jest.mock('firebase/firestore', () => ({
  initializeFirestore: jest.fn(() => ({})),
  memoryLocalCache: jest.fn((opts?: unknown) => ({ __cache: 'memory', opts })),
  memoryEagerGarbageCollector: jest.fn(() => ({ __gc: 'eager' })),
  // Deliberately still mocked although firebaseService.ts no longer imports it:
  // this is the tripwire for re-adding a cache React Native cannot provide.
  persistentLocalCache: jest.fn(() => ({})),
  doc: jest.fn(),
  setDoc: jest.fn(),
  getDoc: jest.fn(),
  getDocs: jest.fn(),
  onSnapshot: jest.fn(),
  deleteDoc: jest.fn(),
  updateDoc: jest.fn(),
  collection: jest.fn(),
  serverTimestamp: jest.fn(),
  increment: jest.fn(),
  runTransaction: jest.fn(),
  disableNetwork: jest.fn(),
  enableNetwork: jest.fn(),
  waitForPendingWrites: jest.fn(),
}));
jest.mock('firebase/functions', () => ({
  getFunctions: jest.fn(() => ({})),
  httpsCallable: jest.fn(),
}));
// Every other test in this file writes USD; the currency describe overrides it.
jest.mock('@/utils/regionCurrency', () => ({
  deviceCurrency: jest.fn(() => 'USD'),
}));
jest.mock('@/services/usageEvents', () => ({
  adoptPreAuthEvents: jest.fn(),
  dropPreAuthEvents: jest.fn(),
  track: jest.fn(),
}));

import {
  auth,
  deserializeFirestoreGame,
  fetchGamesFromFirestore,
  isAccountGone,
  fetchSavedPlayersFromFirestore,
  waitForServerSnapshot,
  setProTrigger,
  markSampleOpened,
  saveGameToFirestore,
  sendVerificationEmail,
  signInWithGoogleCredential,
  signInWithAppleCredential,
  signUpWithEmail,
  signInWithEmail,
  createUserDocument,
  writeUsageEventBatch,
  linkGoogleCredential,
  linkAppleCredential,
  restartFirestoreNetwork,
  restartFirestoreNetworkIfIdle,
  db,
} from '@/services/firebaseService';
import {
  waitForPendingWrites,
  disableNetwork,
  enableNetwork,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  runTransaction,
  increment,
  updateDoc,
  initializeFirestore,
  persistentLocalCache,
  memoryLocalCache,
  memoryEagerGarbageCollector,
} from 'firebase/firestore';
import {
  sendEmailVerification,
  signInWithCredential,
  linkWithCredential,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  getAdditionalUserInfo,
  updateProfile,
} from 'firebase/auth';
import { adoptPreAuthEvents, dropPreAuthEvents, track } from '@/services/usageEvents';
import { Game } from '@/types/game';
import {
  setPendingShare,
  consumePendingShare,
  signupCameFromShare,
  __resetPendingShareForTests,
} from '@/services/pendingShare';

describe('Firestore cache configuration', () => {
  // firebaseService.ts used to pass persistentLocalCache(). React Native has no
  // indexedDB global and this app ships no polyfill, so isIndexedDBAvailable()
  // is false, IndexedDbPersistence's constructor throws UNIMPLEMENTED, and the SDK
  // quietly swaps in a memory cache while logging 'Error using user provided cache.
  // Falling back to memory cache' — a warning the console.warn filter in
  // firebaseService.ts does not suppress. These pin the fallback as the stated config.
  it('never asks for the persistent cache', () => {
    expect(persistentLocalCache).not.toHaveBeenCalled();
  });

  it('asks for the in-memory cache with the EAGER collector', () => {
    // Not a bare memoryLocalCache(): its default is the LRU collector (40MB cap),
    // which is a different provider (LruGcMemoryOfflineComponentProvider +
    // MemoryLruDelegate + LruScheduler) than the fallback this replaces
    // (MemoryOfflineComponentProvider + MemoryEagerDelegate + no scheduler).
    expect(memoryEagerGarbageCollector).toHaveBeenCalled();
    expect(memoryLocalCache).toHaveBeenCalledWith({
      garbageCollector: (memoryEagerGarbageCollector as jest.Mock).mock.results[0].value,
    });
  });

  it('hands that cache to initializeFirestore', () => {
    expect(initializeFirestore).toHaveBeenCalledWith(expect.anything(), {
      localCache: (memoryLocalCache as jest.Mock).mock.results[0].value,
    });
  });
});

describe('deserializeFirestoreGame', () => {
  const baseDoc = {
    id: 'g1',
    name: 'Friday Night',
    date: new Date('2026-07-01T20:00:00Z'),
    status: 'active',
    players: [{ id: 'p1', name: 'Alice' }],
    transactions: [
      { id: 't1', playerId: 'p1', type: 'buyin', amount: 100, timestamp: new Date('2026-07-01T20:05:00Z') },
    ],
    createdAt: new Date('2026-07-01T20:00:00Z'),
    syncedAt: new Date('2026-07-02T01:00:00Z'),
  };

  it('preserves cashUnit so a synced game does not reset to the default', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, cashUnit: 20 });
    expect(game.cashUnit).toBe(20);
  });

  it('preserves cashUnit=0 (Exact)', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, cashUnit: 0 });
    expect(game.cashUnit).toBe(0);
  });

  it('preserves currency', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, currency: 'JPY' });
    expect(game.currency).toBe('JPY');
  });

  it('leaves cashUnit/currency undefined when absent in the document', () => {
    const game = deserializeFirestoreGame(baseDoc);
    expect(game.cashUnit).toBeUndefined();
    expect(game.currency).toBeUndefined();
  });

  it('synthesizes a player preferredPayment into methods so it does not reset after a sync', () => {
    // Post-2.0.3, preferredPayment is derive-on-write only and never lives in memory —
    // see withSynthesizedMethods in utils/paymentMethods.ts. A legacy-only document still
    // round-trips through methods/defaultMethod, which is what every read site now uses.
    const game = deserializeFirestoreGame({
      ...baseDoc,
      players: [{ id: 'p1', name: 'Alice', preferredPayment: { method: 'venmo', handle: '@alice' } }],
    });
    expect(game.players[0].methods).toEqual({ venmo: '@alice' });
    expect(game.players[0].defaultMethod).toBe('venmo');
    // Player no longer has this field at all (Task 9); cast to check withSynthesizedMethods
    // actually strips it at runtime rather than relying on the type system alone.
    expect((game.players[0] as any).preferredPayment).toBeUndefined();
  });

  it('synthesizes a preferredPayment with no handle (e.g. cash) without inventing one', () => {
    const game = deserializeFirestoreGame({
      ...baseDoc,
      players: [{ id: 'p1', name: 'Alice', preferredPayment: { method: 'cash' } }],
    });
    expect(game.players[0].methods).toEqual({ cash: '' });
    expect(game.players[0].defaultMethod).toBe('cash');
  });

  it('leaves preferredPayment undefined when absent on the player', () => {
    const game = deserializeFirestoreGame(baseDoc);
    expect((game.players[0] as any).preferredPayment).toBeUndefined();
  });

  it('round-trips Player.savedPlayerId (must be in the deserialize whitelist)', () => {
    const game = deserializeFirestoreGame({
      id: 'g1',
      name: 'Game',
      date: new Date(),
      createdAt: new Date(),
      status: 'active',
      players: [{ id: 'p1', name: 'Mike', savedPlayerId: 'sp_123' }],
      transactions: [],
    });
    expect(game.players[0].savedPlayerId).toBe('sp_123');
  });

  it('round-trips statsCounted (must be in the deserialize whitelist)', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, statsCounted: true });
    expect(game.statsCounted).toBe(true);
  });

  it('round-trips reopened (must be in the deserialize whitelist)', () => {
    expect(deserializeFirestoreGame({ ...baseDoc, reopened: true }).reopened).toBe(true);
    expect(deserializeFirestoreGame(baseDoc).reopened).toBeUndefined();
  });

  it('leaves statsCounted undefined when absent in the document', () => {
    const game = deserializeFirestoreGame(baseDoc);
    expect(game.statsCounted).toBeUndefined();
  });

  it('preserves imbalanceTolerance through deserialization', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, imbalanceTolerance: 10 });
    expect(game.imbalanceTolerance).toBe(10);
  });

  it('preserves an imbalanceTolerance of 0 (strict) — no falsy coercion', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, imbalanceTolerance: 0 });
    expect(game.imbalanceTolerance).toBe(0);
  });

  it('leaves imbalanceTolerance undefined when absent so the currency default applies', () => {
    const game = deserializeFirestoreGame(baseDoc);
    expect(game.imbalanceTolerance).toBeUndefined();
  });

  it('preserves defaultBuyIn through deserialization', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, defaultBuyIn: 20 });
    expect(game.defaultBuyIn).toBe(20);
  });

  it('preserves a defaultBuyIn of 0 (off) — no falsy coercion', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, defaultBuyIn: 0 });
    expect(game.defaultBuyIn).toBe(0);
  });

  it('leaves defaultBuyIn undefined when absent', () => {
    const game = deserializeFirestoreGame(baseDoc);
    expect(game.defaultBuyIn).toBeUndefined();
  });

  it('preserves methods and defaultMethod through the Firestore whitelist', () => {
    const game = deserializeFirestoreGame({
      ...baseDoc,
      players: [{ id: 'p1', name: 'Alice', methods: { venmo: 'a', zelle: 'b' }, defaultMethod: 'zelle' }],
    });
    expect(game.players[0].methods).toEqual({ venmo: 'a', zelle: 'b' });
    expect(game.players[0].defaultMethod).toBe('zelle');
  });

  it('synthesizes methods from a legacy-only Firestore player', () => {
    const game = deserializeFirestoreGame({
      ...baseDoc,
      players: [{ id: 'p1', name: 'Alice', preferredPayment: { method: 'venmo', handle: 'alice-h' } }],
    });
    expect(game.players[0].methods).toEqual({ venmo: 'alice-h' });
    expect(game.players[0].defaultMethod).toBe('venmo');
  });

  it('leaves both fields undefined when the player has no payment at all', () => {
    const game = deserializeFirestoreGame({ ...baseDoc, players: [{ id: 'p1', name: 'Alice' }] });
    expect(game.players[0].methods).toBeUndefined();
    expect(game.players[0].defaultMethod).toBeUndefined();
  });
});

// The ONLY path a derived preferredPayment takes to a shipped 2.0.2 device is Firestore —
// AsyncStorage is device-local. So this is the leg that actually delivers the dual-write
// safety net; unlike the local round-trip, nothing else pins it.
describe('saveGameToFirestore — outbound legacy dual-write', () => {
  beforeEach(() => {
    (setDoc as jest.Mock).mockClear();
    (setDoc as jest.Mock).mockResolvedValue(undefined);
  });

  function makeGame(players: any[]): Game {
    return {
      id: 'g1',
      name: 'G',
      date: new Date('2026-07-01T00:00:00Z'),
      status: 'active',
      players,
      transactions: [],
      createdAt: new Date('2026-07-01T00:00:00Z'),
    } as Game;
  }

  it('derives preferredPayment onto the Firestore write payload', async () => {
    await saveGameToFirestore('uid1', makeGame([
      { id: 'p1', name: 'Alice', methods: { venmo: 'v', zelle: 'z' }, defaultMethod: 'zelle' },
    ]));
    expect(setDoc as jest.Mock).toHaveBeenCalledTimes(1);
    const payload = (setDoc as jest.Mock).mock.calls[0][1];
    expect(payload.players[0].preferredPayment).toEqual({ method: 'zelle', handle: 'z' });
  });

  it('derives a label-only preferredPayment with no handle key present (Firestore rejects undefined)', async () => {
    await saveGameToFirestore('uid1', makeGame([
      { id: 'p1', name: 'Alice', methods: { venmo: '' }, defaultMethod: 'venmo' },
    ]));
    const payload = (setDoc as jest.Mock).mock.calls[0][1];
    expect(payload.players[0].preferredPayment).toEqual({ method: 'venmo' });
    expect('handle' in payload.players[0].preferredPayment).toBe(false);
  });

  it('never sends serverKnown (local-only flag)', async () => {
    await saveGameToFirestore('uid1', { ...makeGame([]), serverKnown: true } as Game);
    const payload = (setDoc as jest.Mock).mock.calls[0][1];
    expect('serverKnown' in payload).toBe(false);
  });

  // Ultra review 3.2: a game whose stored lists were missing is read with empty ones.
  // Pushing it (outbox flush, currency stamp, edit) would replace the intact remote
  // players/transactions with []. It resolves without writing, so the caller's pending
  // marker is released and nothing retries.
  it('never writes a game marked listsRepaired', async () => {
    await expect(
      saveGameToFirestore('uid1', { ...makeGame([]), listsRepaired: true }),
    ).resolves.toBeUndefined();
    expect(setDoc as jest.Mock).not.toHaveBeenCalled();
  });
});

// onSnapshot test helper (bug-576): the fetches subscribe with
// onSnapshot(ref, { includeMetadataChanges: true }, next, error) and must
// unsubscribe exactly once.
function lastListener() {
  const calls = (onSnapshot as jest.Mock).mock.calls;
  const call = calls[calls.length - 1];
  const unsub = (onSnapshot as jest.Mock).mock.results[calls.length - 1].value as jest.Mock;
  return { next: call[2] as (snap: unknown) => void, error: call[3] as (e: unknown) => void, unsub };
}
const flushPromises = () => new Promise(r => setTimeout(r, 0));
const ref = {} as any;
function resetOnSnapshot() {
  (onSnapshot as jest.Mock).mockReset();
  (onSnapshot as jest.Mock).mockImplementation(() => jest.fn());
}
const gameDoc = (id: string) => ({
  data: () => ({
    id, name: id, date: new Date(0), status: 'completed', players: [], transactions: [], createdAt: new Date(0),
  }),
});
const docSnap = (fromCache: boolean, data?: Record<string, unknown>) => ({
  metadata: { fromCache },
  exists: () => data !== undefined,
  data: () => data,
});

describe('fetchSavedPlayersFromFirestore', () => {
  beforeEach(resetOnSnapshot);

  it('returns players + tombstones when the document exists', async () => {
    const p = fetchSavedPlayersFromFirestore('userA');
    lastListener().next(docSnap(false, { players: [{ name: 'Alice', updatedAt: 5 }], tombstones: { sp_bob: 9 } }));
    expect(await p).toEqual({
      players: [{ name: 'Alice', updatedAt: 5 }],
      tombstones: { sp_bob: 9 },
    });
  });

  it('returns empty players + {} tombstones when the document is missing', async () => {
    const p = fetchSavedPlayersFromFirestore('userA');
    lastListener().next(docSnap(false));
    expect(await p).toEqual({ players: [], tombstones: {} });
  });

  it('defaults players to [] and tombstones to {} when absent or malformed', async () => {
    const p = fetchSavedPlayersFromFirestore('userA');
    lastListener().next(docSnap(false, { tombstones: [1, 2] })); // players missing; tombstones not a map
    expect(await p).toEqual({ players: [], tombstones: {} });
  });

  it('resolves after an offline-then-server sequence', async () => {
    const p = fetchSavedPlayersFromFirestore('userA');
    const { next, unsub } = lastListener();
    next(docSnap(true));
    next(docSnap(false, { players: [{ name: 'Alice', updatedAt: 5 }], tombstones: {} }));
    expect(await p).toEqual({ players: [{ name: 'Alice', updatedAt: 5 }], tombstones: {} });
    expect(unsub).toHaveBeenCalledTimes(1);
    expect(getDoc).not.toHaveBeenCalled();
  });
});

describe('fetchGamesFromFirestore (bug-576)', () => {
  beforeEach(resetOnSnapshot);

  it('ignores an empty fromCache snapshot and resolves with the server snapshot', async () => {
    const p = fetchGamesFromFirestore('userA');
    const { next, unsub } = lastListener();
    next({ metadata: { fromCache: true }, docs: [] });
    next({ metadata: { fromCache: false }, docs: [gameDoc('g1')] });
    const games = await p;
    expect(games.map(g => g.id)).toEqual(['g1']);
    expect(unsub).toHaveBeenCalledTimes(1);
    expect(getDocs).not.toHaveBeenCalled();
  });

  it('subscribes with includeMetadataChanges', () => {
    fetchGamesFromFirestore('userA').catch(() => {});
    expect((onSnapshot as jest.Mock).mock.calls[0][1]).toEqual({ includeMetadataChanges: true });
  });
});

describe('waitForServerSnapshot', () => {
  beforeEach(resetOnSnapshot);

  it('never resolves on cache-only snapshots', async () => {
    let settled = false;
    waitForServerSnapshot(ref).then(() => { settled = true; }, () => { settled = true; });
    lastListener().next({ metadata: { fromCache: true }, docs: [] });
    await flushPromises();
    expect(settled).toBe(false);
  });

  it('abort unsubscribes once and rejects with AbortError', async () => {
    const c = new AbortController();
    const p = waitForServerSnapshot(ref, c.signal);
    const { unsub } = lastListener();
    c.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(unsub).toHaveBeenCalledTimes(1);
  });

  it('an already-aborted signal rejects without subscribing', async () => {
    const c = new AbortController();
    c.abort();
    await expect(waitForServerSnapshot(ref, c.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(onSnapshot).not.toHaveBeenCalled();
  });

  it('a listener error unsubscribes once and rejects with that error', async () => {
    const p = waitForServerSnapshot(ref);
    const { error, unsub } = lastListener();
    const err = Object.assign(new Error('denied'), { code: 'permission-denied' });
    error(err);
    await expect(p).rejects.toBe(err);
    expect(unsub).toHaveBeenCalledTimes(1);
  });

  it('a server snapshot after abort does not unsubscribe twice', async () => {
    const c = new AbortController();
    const p = waitForServerSnapshot(ref, c.signal);
    const { next, unsub } = lastListener();
    c.abort();
    next({ metadata: { fromCache: false }, docs: [] });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(unsub).toHaveBeenCalledTimes(1);
  });
});

describe('isAccountGone', () => {
  afterEach(() => {
    (auth as any).currentUser = null;
  });
  const withReload = (impl: () => Promise<void>) => {
    (auth as any).currentUser = { reload: jest.fn(impl) };
  };

  it('is false when reload succeeds (the account exists)', async () => {
    withReload(async () => {});
    expect(await isAccountGone()).toBe(false);
  });

  it.each(['auth/user-not-found', 'auth/user-token-expired'])('is true on %s', async code => {
    withReload(async () => { throw Object.assign(new Error(code), { code }); });
    expect(await isAccountGone()).toBe(true);
  });

  it('is undefined on a network error (cannot tell)', async () => {
    withReload(async () => {
      throw Object.assign(new Error('net'), { code: 'auth/network-request-failed' });
    });
    expect(await isAccountGone()).toBeUndefined();
  });

  it('is undefined with no signed-in user', async () => {
    (auth as any).currentUser = null;
    expect(await isAccountGone()).toBeUndefined();
  });
});

// Regression guard for the OAuth doc-creation defect: the modular Firebase SDK's
// UserCredential has no `additionalUserInfo` property, so gating createUserDocument
// on `(result as any).additionalUserInfo?.isNewUser` meant Apple/Google accounts
// never got a /users/{uid} doc — which broke trials, currency, and stat tracking.
describe('OAuth sign-in creates the user document unconditionally', () => {
  beforeEach(() => {
    (setDoc as jest.Mock).mockClear();
    (setDoc as jest.Mock).mockResolvedValue(undefined);
    // Modular UserCredential carries NO additionalUserInfo — mirror that here.
    (signInWithCredential as jest.Mock).mockResolvedValue({
      user: { uid: 'oauthUid', email: 'user@example.com', displayName: null, photoURL: null },
    });
    // Doc does not exist yet, so createUserDocument proceeds to write it.
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => false });
  });

  it('Google sign-in writes the user doc even though isNewUser is unavailable', async () => {
    await signInWithGoogleCredential('id-token');
    expect(setDoc as jest.Mock).toHaveBeenCalledTimes(1);
    expect((setDoc as jest.Mock).mock.calls[0][1]).toEqual(
      expect.objectContaining({ tier: 'free', totalGamesPlayed: 0, biggestPot: 0 }),
    );
  });

  it('Apple sign-in writes the user doc even though isNewUser is unavailable', async () => {
    await signInWithAppleCredential('identity-token');
    expect(setDoc as jest.Mock).toHaveBeenCalledTimes(1);
    expect((setDoc as jest.Mock).mock.calls[0][1]).toEqual(
      expect.objectContaining({ tier: 'free', totalGamesPlayed: 0, biggestPot: 0 }),
    );
  });

  it('does not overwrite an existing doc (createUserDocument is a no-op)', async () => {
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => true });
    await signInWithGoogleCredential('id-token');
    expect(setDoc as jest.Mock).not.toHaveBeenCalled();
  });
});

// signupSource: a sticky device flag (set by setPendingShare, survives consume) decides
// whether a NEW user doc says 'share' or 'direct'.
describe('createUserDocument currency', () => {
  const { deviceCurrency } = jest.requireMock('@/utils/regionCurrency') as { deviceCurrency: jest.Mock };
  beforeEach(() => {
    __resetPendingShareForTests();
    (setDoc as jest.Mock).mockClear();
    (setDoc as jest.Mock).mockResolvedValue(undefined);
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => false });
    deviceCurrency.mockClear();
    deviceCurrency.mockReturnValue('USD');
    (signInWithCredential as jest.Mock).mockResolvedValue({
      user: { uid: 'oauthUid', email: 'user@example.com', displayName: null, photoURL: null },
    });
  });

  it('a new account gets the device region currency', async () => {
    deviceCurrency.mockReturnValue('NOK');
    await signInWithGoogleCredential('id-token');
    expect((setDoc as jest.Mock).mock.calls[0][1].currency).toBe('NOK');
  });

  it('a new account in a USD region gets USD', async () => {
    await signInWithGoogleCredential('id-token');
    expect((setDoc as jest.Mock).mock.calls[0][1].currency).toBe('USD');
  });

  it('an existing account is not written and the region is not read', async () => {
    deviceCurrency.mockReturnValue('NOK');
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => true });
    await signInWithGoogleCredential('id-token');
    expect(setDoc as jest.Mock).not.toHaveBeenCalled();
    expect(deviceCurrency).not.toHaveBeenCalled();
  });
});

describe('createUserDocument signupSource', () => {
  const SHARE_ID = 'aB3dEfGh1JkLmN0pQrSt';
  beforeEach(() => {
    __resetPendingShareForTests();
    (setDoc as jest.Mock).mockClear();
    (setDoc as jest.Mock).mockResolvedValue(undefined);
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => false });
    (signInWithCredential as jest.Mock).mockResolvedValue({
      user: { uid: 'oauthUid', email: 'user@example.com', displayName: null, photoURL: null },
    });
  });

  it('new doc with no share flag is direct', async () => {
    await signInWithGoogleCredential('id-token');
    expect((setDoc as jest.Mock).mock.calls[0][1].signupSource).toBe('direct');
  });

  it('new doc with the flag set is share, and the flag is cleared afterward', async () => {
    setPendingShare(SHARE_ID);
    await signInWithGoogleCredential('id-token');
    expect((setDoc as jest.Mock).mock.calls[0][1].signupSource).toBe('share');
    expect(signupCameFromShare()).toBe(false);
  });

  it('is still share when the pending share was consumed before the doc was created (Google/Apple order)', async () => {
    setPendingShare(SHARE_ID);
    expect(consumePendingShare()).toBe(SHARE_ID);
    await signInWithAppleCredential('identity-token');
    expect((setDoc as jest.Mock).mock.calls[0][1].signupSource).toBe('share');
  });

  it('email signup records share too', async () => {
    const user = { uid: 'e', email: 'e@x.com', photoURL: null, getIdToken: jest.fn() };
    (createUserWithEmailAndPassword as jest.Mock).mockResolvedValue({ user });
    setPendingShare(SHARE_ID);
    await signUpWithEmail('e@x.com', 'pw123456');
    expect((setDoc as jest.Mock).mock.calls[0][1].signupSource).toBe('share');
  });

  it('existing doc + flag set: no write, flag cleared, so a later new account is direct', async () => {
    setPendingShare(SHARE_ID);
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => true });
    await signInWithGoogleCredential('id-token');
    expect(setDoc as jest.Mock).not.toHaveBeenCalled();
    expect(signupCameFromShare()).toBe(false);

    (getDoc as jest.Mock).mockResolvedValue({ exists: () => false });
    await signInWithGoogleCredential('id-token');
    expect((setDoc as jest.Mock).mock.calls[0][1].signupSource).toBe('direct');
  });

  it('keeps the flag when setDoc fails', async () => {
    setPendingShare(SHARE_ID);
    (setDoc as jest.Mock).mockRejectedValue(Object.assign(new Error('x'), { code: 'unavailable' }));
    await expect(signInWithGoogleCredential('id-token')).rejects.toBeDefined();
    expect(signupCameFromShare()).toBe(true);
  });
});

// The app no longer collects, stores or shows an account name.
describe('no account name', () => {
  beforeEach(() => {
    (setDoc as jest.Mock).mockClear();
    (setDoc as jest.Mock).mockResolvedValue(undefined);
    (updateProfile as jest.Mock).mockClear();
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => false });
  });

  it('the user doc has no displayName, even when the provider supplies one', async () => {
    (signInWithCredential as jest.Mock).mockResolvedValue({
      user: { uid: 'g', email: 'g@x.com', displayName: 'Google Name', photoURL: null },
    });
    await signInWithGoogleCredential('id-token');
    expect('displayName' in (setDoc as jest.Mock).mock.calls[0][1]).toBe(false);
  });

  it('Apple sign-in never sets a profile name', async () => {
    (signInWithCredential as jest.Mock).mockResolvedValue({
      user: { uid: 'a', email: 'a@x.com', displayName: null, photoURL: null },
    });
    // A stray name argument from an old caller must still be ignored.
    await (signInWithAppleCredential as any)('identity-token', 'Jane Doe');
    expect(updateProfile).not.toHaveBeenCalled();
    expect('displayName' in (setDoc as jest.Mock).mock.calls[0][1]).toBe(false);
  });

  it('email signup takes no name and sets no profile name', async () => {
    (createUserWithEmailAndPassword as jest.Mock).mockResolvedValue({
      user: { uid: 'u', email: 'e@x.com', photoURL: null, getIdToken: jest.fn() },
    });
    await signUpWithEmail('e@x.com', 'pw123456');
    expect(createUserWithEmailAndPassword).toHaveBeenCalledWith(auth, 'e@x.com', 'pw123456');
    expect(updateProfile).not.toHaveBeenCalled();
    expect('displayName' in (setDoc as jest.Mock).mock.calls[0][1]).toBe(false);
  });
});

describe('profile counters (1.8)', () => {
  it('no longer exports profile counter writers', () => {
    const service = jest.requireActual('../firebaseService');
    expect('incrementProfileStats' in service).toBe(false);
    expect('reverseProfileStats' in service).toBe(false);
  });
});

describe('setProTrigger', () => {
  const SENTINEL = { __serverTimestamp: true };
  const USER_REF = { __ref: 'users/u1' };

  beforeEach(() => {
    (doc as jest.Mock).mockReset();
    (doc as jest.Mock).mockReturnValue(USER_REF);
    (serverTimestamp as jest.Mock).mockReturnValue(SENTINEL);
    (updateDoc as jest.Mock).mockReset();
    (updateDoc as jest.Mock).mockResolvedValue(undefined);
  });

  it('writes proTrigger and a server proTriggerAt to users/{uid} in one updateDoc', async () => {
    await setProTrigger('u1', 'stat:hotStreak');
    expect(doc).toHaveBeenCalledWith(db, 'users', 'u1');
    expect(updateDoc).toHaveBeenCalledTimes(1);
    expect(updateDoc).toHaveBeenCalledWith(USER_REF, {
      proTrigger: 'stat:hotStreak',
      proTriggerAt: SENTINEL,
    });
  });

  it('resolves without throwing when updateDoc rejects (a lost write is accepted)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    (updateDoc as jest.Mock).mockRejectedValueOnce(new Error('permission-denied'));
    await expect(setProTrigger('u1', 'stat:hotStreak')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('markSampleOpened', () => {
  const SENTINEL = { __serverTimestamp: true };
  const USER_REF = { __ref: 'users/uid1' };

  beforeEach(() => {
    (doc as jest.Mock).mockReset();
    (doc as jest.Mock).mockReturnValue(USER_REF);
    (serverTimestamp as jest.Mock).mockReturnValue(SENTINEL);
    (updateDoc as jest.Mock).mockReset();
    (updateDoc as jest.Mock).mockResolvedValue(undefined);
  });

  it('writes a server sampleOpenedAt to users/{uid}', async () => {
    await markSampleOpened('uid1');
    expect(doc).toHaveBeenCalledWith(db, 'users', 'uid1');
    expect(updateDoc).toHaveBeenCalledTimes(1);
    expect(updateDoc).toHaveBeenCalledWith(USER_REF, { sampleOpenedAt: SENTINEL });
  });

  it('resolves and warns when updateDoc rejects', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    (updateDoc as jest.Mock).mockRejectedValueOnce(new Error('permission-denied'));
    await expect(markSampleOpened('uid1')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('sendVerificationEmail', () => {
  afterEach(() => {
    (auth as any).currentUser = null;
  });

  it('sends a verification email to the signed-in user', async () => {
    (auth as any).currentUser = { uid: 'u1' };
    await sendVerificationEmail();
    expect(sendEmailVerification).toHaveBeenCalledWith({ uid: 'u1' });
  });

  it('throws when there is no signed-in user', async () => {
    (auth as any).currentUser = null;
    await expect(sendVerificationEmail()).rejects.toThrow('No authenticated user');
  });
});

describe('account linking', () => {
  afterEach(() => {
    (auth as any).currentUser = null;
    jest.clearAllMocks();
  });

  it('linkGoogleCredential links the google credential to the current user', async () => {
    (auth as any).currentUser = { uid: 'u1' };
    (GoogleAuthProvider.credential as jest.Mock).mockReturnValueOnce({ __g: true });
    (linkWithCredential as jest.Mock).mockResolvedValueOnce({ user: { uid: 'u1', providerData: [{ providerId: 'google.com' }] } });

    const user = await linkGoogleCredential('id-token');

    expect(GoogleAuthProvider.credential).toHaveBeenCalledWith('id-token');
    expect(linkWithCredential).toHaveBeenCalledWith({ uid: 'u1' }, { __g: true });
    expect(user).toEqual({ uid: 'u1', providerData: [{ providerId: 'google.com' }] });
  });

  it('linkGoogleCredential throws when there is no signed-in user', async () => {
    (auth as any).currentUser = null;
    await expect(linkGoogleCredential('id-token')).rejects.toThrow('No authenticated user');
  });

  it('linkAppleCredential links the apple credential to the current user', async () => {
    (auth as any).currentUser = { uid: 'u1' };
    (linkWithCredential as jest.Mock).mockResolvedValueOnce({ user: { uid: 'u1' } });

    const user = await linkAppleCredential('identity-token');

    expect(linkWithCredential).toHaveBeenCalled();
    expect(user).toEqual({ uid: 'u1' });
  });

  it('linkAppleCredential throws when there is no signed-in user', async () => {
    (auth as any).currentUser = null;
    await expect(linkAppleCredential('identity-token')).rejects.toThrow('No authenticated user');
  });

  it('propagates auth/credential-already-in-use so the UI can map it', async () => {
    (auth as any).currentUser = { uid: 'u1' };
    (linkWithCredential as jest.Mock).mockRejectedValueOnce({ code: 'auth/credential-already-in-use' });
    await expect(linkGoogleCredential('id-token')).rejects.toMatchObject({ code: 'auth/credential-already-in-use' });
  });
});

/**
 * bug-420. The remote half of the game path. applyPaymentInvariant now keeps every method the
 * user added, handle or not, so a '' handle has to survive BOTH directions here — otherwise a
 * blank Cash row saves locally, is stripped on the Firestore write, and comes back missing
 * after the next remote merge: Heagen's exact symptom, one app reload later.
 */
describe('game payment fidelity for handle-less methods (bug-420)', () => {
  beforeEach(() => {
    (setDoc as jest.Mock).mockClear();
    (setDoc as jest.Mock).mockResolvedValue(undefined);
  });

  it('writes an empty-handle method rather than stripping it (stripUndefined keeps "")', async () => {
    await saveGameToFirestore('uid1', {
      id: 'g1', name: 'G', date: new Date('2026-07-01T00:00:00Z'), status: 'active',
      players: [{ id: 'p1', name: 'Alice', methods: { cash: '', venmo: 'v' }, defaultMethod: 'venmo' }],
      transactions: [], createdAt: new Date('2026-07-01T00:00:00Z'),
    } as any);
    const payload = (setDoc as jest.Mock).mock.calls[0][1];
    expect(payload.players[0].methods).toEqual({ cash: '', venmo: 'v' });
    // The derived legacy field still tracks the default only, so a 2.0.2 reader is unchanged.
    expect(payload.players[0].preferredPayment).toEqual({ method: 'venmo', handle: 'v' });
  });

  it('reads an empty-handle method back through the deserialize whitelist', () => {
    const game = deserializeFirestoreGame({
      id: 'g1', name: 'G', date: new Date('2026-07-01T00:00:00Z'), status: 'active',
      players: [{ id: 'p1', name: 'Alice', methods: { cash: '', venmo: 'v' }, defaultMethod: 'venmo' }],
      transactions: [], createdAt: new Date('2026-07-01T00:00:00Z'),
    });
    expect(game.players[0].methods).toEqual({ cash: '', venmo: 'v' });
    expect(game.players[0].defaultMethod).toBe('venmo');
  });

  it('does not let a stale legacy field overwrite a kept blank method', () => {
    // withSynthesizedMethods must return `rest` untouched whenever methods is present, even
    // when the map holds only blanks alongside a filled entry.
    const game = deserializeFirestoreGame({
      id: 'g1', name: 'G', date: new Date('2026-07-01T00:00:00Z'), status: 'active',
      players: [{
        id: 'p1', name: 'Alice',
        methods: { cash: '', venmo: 'v' }, defaultMethod: 'venmo',
        preferredPayment: { method: 'zelle', handle: 'stale@x.com' },
      }],
      transactions: [], createdAt: new Date('2026-07-01T00:00:00Z'),
    });
    expect(game.players[0].methods).toEqual({ cash: '', venmo: 'v' });
    expect((game.players[0] as any).preferredPayment).toBeUndefined();
  });
});

describe('restartFirestoreNetwork', () => {
  beforeEach(() => {
    (disableNetwork as jest.Mock).mockReset();
    (enableNetwork as jest.Mock).mockReset();
  });

  it('disables then enables the network', async () => {
    const order: string[] = [];
    (disableNetwork as jest.Mock).mockImplementation(async () => { order.push('disable'); });
    (enableNetwork as jest.Mock).mockImplementation(async () => { order.push('enable'); });
    await restartFirestoreNetwork();
    expect(order).toEqual(['disable', 'enable']);
    expect(disableNetwork).toHaveBeenCalledWith(db);
    expect(enableNetwork).toHaveBeenCalledWith(db);
  });

  it('enables the network and resolves when disable rejects', async () => {
    (disableNetwork as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    (enableNetwork as jest.Mock).mockResolvedValue(undefined);
    await expect(restartFirestoreNetwork()).resolves.toBeUndefined();
    expect(enableNetwork).toHaveBeenCalledTimes(1);
  });

  it('resolves when enable rejects', async () => {
    (disableNetwork as jest.Mock).mockResolvedValue(undefined);
    (enableNetwork as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    await expect(restartFirestoreNetwork()).resolves.toBeUndefined();
  });

  it('concurrent calls share one restart', async () => {
    let release!: () => void;
    (disableNetwork as jest.Mock).mockImplementation(() => new Promise<void>(r => { release = r; }));
    (enableNetwork as jest.Mock).mockResolvedValue(undefined);
    const a = restartFirestoreNetwork();
    const b = restartFirestoreNetwork();
    expect(b).toBe(a);
    release();
    await a;
    expect(disableNetwork).toHaveBeenCalledTimes(1);
    expect(enableNetwork).toHaveBeenCalledTimes(1);
  });

  it('restarts again after the previous restart finished', async () => {
    (disableNetwork as jest.Mock).mockResolvedValue(undefined);
    (enableNetwork as jest.Mock).mockResolvedValue(undefined);
    await restartFirestoreNetwork();
    await restartFirestoreNetwork();
    expect(disableNetwork).toHaveBeenCalledTimes(2);
    expect(enableNetwork).toHaveBeenCalledTimes(2);
  });
});

describe('usage events on sign-up and sign-in', () => {
  const newUser = { uid: 'u1', email: 'e@x.com', photoURL: null, getIdToken: jest.fn() };

  beforeEach(() => {
    __resetPendingShareForTests();
    (adoptPreAuthEvents as jest.Mock).mockClear();
    (dropPreAuthEvents as jest.Mock).mockClear();
    (track as jest.Mock).mockClear();
    (setDoc as jest.Mock).mockReset().mockResolvedValue(undefined);
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => false });
    (getAdditionalUserInfo as jest.Mock).mockReset().mockReturnValue(null);
    (createUserWithEmailAndPassword as jest.Mock).mockResolvedValue({ user: newUser });
    (signInWithEmailAndPassword as jest.Mock).mockResolvedValue({ user: newUser });
    (signInWithCredential as jest.Mock).mockResolvedValue({ user: newUser });
  });

  it('createUserDocument is true only when it wrote the doc', async () => {
    await expect(createUserDocument(newUser as any)).resolves.toBe(true);
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => true });
    await expect(createUserDocument(newUser as any)).resolves.toBe(false);
  });

  it('createUserDocument passes a retry result through', async () => {
    jest.useFakeTimers();
    try {
      (setDoc as jest.Mock)
        .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'permission-denied' }))
        .mockResolvedValueOnce(undefined);
      const result = createUserDocument(newUser as any);
      await jest.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('email sign-up adopts, then records signup_completed, before the doc write', async () => {
    await signUpWithEmail('e@x.com', 'pw123456');
    expect(adoptPreAuthEvents).toHaveBeenCalledWith('u1');
    expect(track).toHaveBeenCalledWith('signup_completed', { method: 'email' });
    const adoptAt = (adoptPreAuthEvents as jest.Mock).mock.invocationCallOrder[0];
    expect(adoptAt).toBeLessThan((track as jest.Mock).mock.invocationCallOrder[0]);
    expect((track as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (getDoc as jest.Mock).mock.invocationCallOrder.at(-1)!,
    );
    expect(dropPreAuthEvents).not.toHaveBeenCalled();
  });

  it('email sign-up records even when the doc already exists (heal won the race)', async () => {
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => true });
    await signUpWithEmail('e@x.com', 'pw123456');
    expect(adoptPreAuthEvents).toHaveBeenCalledWith('u1');
    expect(track).toHaveBeenCalledWith('signup_completed', { method: 'email' });
  });

  it('email sign-up records even when the doc write fails', async () => {
    (setDoc as jest.Mock).mockRejectedValue(Object.assign(new Error('x'), { code: 'unavailable' }));
    await expect(signUpWithEmail('e@x.com', 'pw123456')).rejects.toBeDefined();
    expect(adoptPreAuthEvents).toHaveBeenCalledWith('u1');
    expect(track).toHaveBeenCalledWith('signup_completed', { method: 'email' });
  });

  it.each([
    ['missing doc (repair)', false],
    ['existing doc', true],
  ])('email sign-in always drops the pre-auth events: %s', async (_label, exists) => {
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => exists });
    await signInWithEmail('e@x.com', 'pw123456');
    expect(dropPreAuthEvents).toHaveBeenCalledTimes(1);
    expect(adoptPreAuthEvents).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  const oauth = [
    ['google', () => signInWithGoogleCredential('id-token')],
    ['apple', () => signInWithAppleCredential('identity-token')],
  ] as const;

  describe.each(oauth)('%s', (method, run) => {
    it.each([
      ['the doc is written', false],
      ['the doc already exists', true],
    ])('isNewUser true: adopts and records signup_completed when %s', async (_l, exists) => {
      (getAdditionalUserInfo as jest.Mock).mockReturnValue({ isNewUser: true });
      (getDoc as jest.Mock).mockResolvedValue({ exists: () => exists });
      await run();
      expect(adoptPreAuthEvents).toHaveBeenCalledWith('u1');
      expect(track).toHaveBeenCalledWith('signup_completed', { method });
      expect(dropPreAuthEvents).not.toHaveBeenCalled();
    });

    it.each([
      ['the doc is written (repair)', false],
      ['the doc already exists', true],
    ])('isNewUser false: drops when %s', async (_l, exists) => {
      (getAdditionalUserInfo as jest.Mock).mockReturnValue({ isNewUser: false });
      (getDoc as jest.Mock).mockResolvedValue({ exists: () => exists });
      await run();
      expect(dropPreAuthEvents).toHaveBeenCalledTimes(1);
      expect(adoptPreAuthEvents).not.toHaveBeenCalled();
      expect(track).not.toHaveBeenCalled();
    });

    it('no additional user info counts as an existing account', async () => {
      await run();
      expect(dropPreAuthEvents).toHaveBeenCalledTimes(1);
      expect(adoptPreAuthEvents).not.toHaveBeenCalled();
    });

    it('decides before the doc write, so a write failure still records', async () => {
      (getAdditionalUserInfo as jest.Mock).mockReturnValue({ isNewUser: true });
      (setDoc as jest.Mock).mockRejectedValue(Object.assign(new Error('x'), { code: 'unavailable' }));
      await expect(run()).rejects.toBeDefined();
      expect(track).toHaveBeenCalledWith('signup_completed', { method });
    });
  });
});

describe('writeUsageEventBatch (R7: only the signed-in uid may write)', () => {
  const batch = { batchId: 'inst_1', events: [{ n: 'app_open', t: 1 }] } as never;
  const meta = {
    installId: 'inst',
    appVersion: '2.1.1',
    profile: 'production',
    platform: 'ios',
    dev: false,
  } as never;

  beforeEach(() => {
    (setDoc as jest.Mock).mockReset().mockResolvedValue(undefined);
    (doc as jest.Mock).mockClear();
  });
  afterEach(() => {
    (auth as any).currentUser = null;
  });

  it.each([
    ['null', null],
    ['another uid', { uid: 'someone-else' }],
  ])('rejects retryably and does not write when currentUser is %s', async (_label, user) => {
    (auth as any).currentUser = user;
    await expect(writeUsageEventBatch('u1', batch, meta)).rejects.toMatchObject({ code: 'unavailable' });
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('writes users/<uid>/events/<batchId> when the uid matches', async () => {
    (auth as any).currentUser = { uid: 'u1' };
    await writeUsageEventBatch('u1', batch, meta);
    expect(doc).toHaveBeenCalledWith(db, 'users', 'u1', 'events', 'inst_1');
    expect(setDoc).toHaveBeenCalledTimes(1);
  });
});

describe('activity persistence', () => {
  const entry = { id: 'a1', kind: 'buyin_set', playerId: 'p1', playerName: 'Alice', to: 50 };
  const baseDoc = {
    id: 'g1',
    name: 'G',
    date: new Date('2026-07-01T00:00:00Z'),
    status: 'active',
    players: [],
    transactions: [],
    createdAt: new Date('2026-07-01T00:00:00Z'),
  };

  it('deserializeFirestoreGame converts activity Timestamps to Dates', () => {
    const d = new Date('2026-12-23T10:00:00Z');
    const game = deserializeFirestoreGame({
      ...baseDoc,
      activity: [{ ...entry, at: { toDate: () => d } }],
    });
    expect(game.activity).toHaveLength(1);
    expect(game.activity![0].at).toBeInstanceOf(Date);
    expect(game.activity![0].at.getTime()).toBe(d.getTime());
    expect(game.activity![0].playerName).toBe('Alice');
  });

  it('missing activity stays undefined', () => {
    expect(deserializeFirestoreGame(baseDoc).activity).toBeUndefined();
  });

  it('saveGameToFirestore writes activity', async () => {
    (setDoc as jest.Mock).mockClear();
    (setDoc as jest.Mock).mockResolvedValue(undefined);
    const at = new Date('2026-12-23T10:00:00Z');
    await saveGameToFirestore('uid1', { ...baseDoc, activity: [{ ...entry, at }] } as unknown as Game);
    const payload = (setDoc as jest.Mock).mock.calls[0][1];
    expect(payload.activity).toHaveLength(1);
    expect(payload.activity[0].id).toBe('a1');
    expect(payload.activity[0].at).toBeInstanceOf(Date);
    expect(payload.activity[0].at.getTime()).toBe(at.getTime());
  });
});

describe('restartFirestoreNetworkIfIdle', () => {
  beforeEach(() => {
    (disableNetwork as jest.Mock).mockReset().mockResolvedValue(undefined);
    (enableNetwork as jest.Mock).mockReset().mockResolvedValue(undefined);
    (waitForPendingWrites as jest.Mock).mockReset();
  });

  it('restarts when no write is waiting for the server', async () => {
    (waitForPendingWrites as jest.Mock).mockResolvedValue(undefined);
    await expect(restartFirestoreNetworkIfIdle(50)).resolves.toBe(true);
    expect(waitForPendingWrites).toHaveBeenCalledWith(db);
    expect(disableNetwork).toHaveBeenCalledTimes(1);
    expect(enableNetwork).toHaveBeenCalledTimes(1);
  });

  it('does not restart while a write is unacknowledged (a restart would resend it)', async () => {
    (waitForPendingWrites as jest.Mock).mockReturnValue(new Promise(() => {}));
    await expect(restartFirestoreNetworkIfIdle(50)).resolves.toBe(false);
    expect(disableNetwork).not.toHaveBeenCalled();
    expect(enableNetwork).not.toHaveBeenCalled();
  });

  it('does not restart when the pending-writes check rejects', async () => {
    (waitForPendingWrites as jest.Mock).mockRejectedValue(new Error('terminated'));
    await expect(restartFirestoreNetworkIfIdle(50)).resolves.toBe(false);
    expect(disableNetwork).not.toHaveBeenCalled();
  });
});
