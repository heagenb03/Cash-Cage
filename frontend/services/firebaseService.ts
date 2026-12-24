import { initializeApp, getApps } from 'firebase/app';
import { deviceCurrency } from '@/utils/regionCurrency';
import {
  initializeAuth,
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithCredential,
  getAdditionalUserInfo,
  linkWithCredential,
  signOut,
  sendPasswordResetEmail,
  sendEmailVerification,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  deleteUser,
  GoogleAuthProvider,
  OAuthProvider,
  User,
  type UserCredential,
} from 'firebase/auth';
// getReactNativePersistence is exported at runtime via Metro's react-native
// condition but is absent from firebase/auth's TypeScript types in SDK 12.
// @ts-ignore
import { getReactNativePersistence } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import {
  initializeFirestore,
  memoryLocalCache,
  memoryEagerGarbageCollector,
  doc,
  setDoc,
  getDoc,
  onSnapshot,
  deleteDoc,
  updateDoc,
  collection,
  serverTimestamp,
  runTransaction,
  disableNetwork,
  enableNetwork,
  waitForPendingWrites,
  type DocumentReference,
  type DocumentSnapshot,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import { Game } from '@/types/game';
import { withLegacyPayment, withSynthesizedMethods } from '@/utils/paymentMethods';
import type { SavedPlayer } from '@/services/savedPlayersService';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { TRIAL_DURATION_DAYS } from '@/utils/trialUtils';
import { signupCameFromShare, clearSignupFromShare } from '@/services/pendingShare';
// usageEvents imports nothing from this module (its sender is registered at runtime), so no cycle.
import {
  adoptPreAuthEvents,
  dropPreAuthEvents,
  track,
  type UsageSender,
} from '@/services/usageEvents';
import { toBatchDoc } from '@/utils/usageEventBatch';
import { initAppCheck } from '@/services/appCheck';

// ---------------------------------------------------------------------------
// Firebase config — values come from environment variables.
// Set these in frontend/.env.local before running:
//   EXPO_PUBLIC_FIREBASE_API_KEY=...
//   EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=...
//   EXPO_PUBLIC_FIREBASE_PROJECT_ID=...
//   EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET=...
//   EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
//   EXPO_PUBLIC_FIREBASE_APP_ID=...
// ---------------------------------------------------------------------------
const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

// Prevent duplicate initialization in dev hot-reload
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

// App Check before any other service so its first requests carry a token.
initAppCheck(app);

// Firebase Functions instance
const firebaseFunctions = getFunctions(app);

// Auth — explicitly configured with AsyncStorage persistence so auth state
// survives app restarts. Required for React Native (in-memory is the default).
// initializeAuth throws if called twice (e.g. hot-reload) — fall back to getAuth.
export const auth = (() => {
  try {
    return initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch {
    return getAuth(app);
  }
})();

// Firestore — IN-MEMORY cache, stated explicitly.
//
// This asked for persistentLocalCache() until 2026-08-21 and, ON THE PLATFORM THAT
// SHIPS, never got it. The SDK gates IndexedDb persistence on isIndexedDBAvailable(),
// which is literally `typeof indexedDB === 'object'`; React Native has no such global
// and this app ships no polyfill, so IndexedDbPersistence threw UNIMPLEMENTED on the
// FIRST Firestore operation after launch (the offline components initialise lazily,
// not at boot), the SDK caught it, swapped in a memory cache, and logged "Error using
// user provided cache. Falling back to memory cache" — which the console.warn filter
// below does NOT suppress. Verified by driving the same dist/index.rn.js bundle Metro
// loads, with no indexedDB global.
//
// `expo start --web` is the exception and DID get IndexedDb persistence: Metro resolves
// firebase/firestore through the browser condition there, and a browser has indexedDB.
// This change takes that away from the web dev target. Deliberate: there is no shipped
// web build (firebase.json hosting serves public/, four static files, no Expo export),
// and durability is AsyncStorage's job on every platform anyway. Do NOT reintroduce it
// as a Platform.OS branch — under jest-expo/node Platform.OS is 'web', so the tests
// would pin the branch that does not ship and leave the one that does unpinned.
//
// memoryLocalCache({ garbageCollector: memoryEagerGarbageCollector() }) IS that
// fallback, requested up front: identical MemoryOfflineComponentProvider +
// MemoryEagerDelegate + no gcScheduler. On React Native, runtime behaviour is
// therefore unchanged; the warning and the false claim are gone. Do NOT simplify to a bare memoryLocalCache() — its
// default collector is LRU (40MB), a different provider and a different cache.
//
// Consequence, and it is deliberate: Firestore keeps NO write queue across a process
// restart. Offline durability is the app's own job — AsyncStorage is the source of
// truth and syncService re-pushes unacked writes on launch. Real Firestore persistence
// on React Native would mean migrating to @react-native-firebase/firestore.
export const db = initializeFirestore(app, {
  localCache: memoryLocalCache({ garbageCollector: memoryEagerGarbageCollector() }),
});

// Suppress the raw Firebase offline warning — the app handles offline state
// gracefully via NetworkContext and the offline strip in the tab header, so this noisy log is not useful.
const _originalWarn = console.warn;
console.warn = (...args: any[]) => {
  if (
    typeof args[0] === 'string' &&
    args[0].includes('@firebase/firestore') &&
    args[0].includes('Could not reach Cloud Firestore backend')
  ) {
    return;
  }
  _originalWarn.apply(console, args);
};

// ---------------------------------------------------------------------------
// User document helpers
// ---------------------------------------------------------------------------

/** Create the /users/{uid} document on first sign-in.
 *  Retries on permission-denied to handle the token propagation delay that
 *  occurs immediately after createUserWithEmailAndPassword.
 *  Resolves true only when this call (or its retry) wrote the doc; false when it already existed. */
export async function createUserDocument(user: User, attempt = 0): Promise<boolean> {
  try {
    const userRef = doc(db, 'users', user.uid);
    const snapshot = await getDoc(userRef);
    if (snapshot.exists()) {
      // An existing account never consumes the flag as its own signup; drop it so a
      // later brand-new account without a link is recorded as 'direct'.
      clearSignupFromShare();
      return false;
    }

    await setDoc(userRef, {
      email: user.email ?? '',
      photoURL: user.photoURL ?? null,
      createdAt: serverTimestamp(),
      tier: 'free',
      totalGamesPlayed: 0,
      totalMoneyTracked: 0,
      totalPlayersHosted: 0,
      biggestPot: 0,
      proSince: null,
      trialEndsAt: new Date(Date.now() + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000),
      // Region currency for a NEW account only; an existing doc returned above.
      currency: deviceCurrency(),
      signupSource: signupCameFromShare() ? 'share' : 'direct',
    });
    clearSignupFromShare();
    return true;
  } catch (err: any) {
    if (err?.code === 'permission-denied' && attempt < 4) {
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
      return createUserDocument(user, attempt + 1);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Email / Password
// ---------------------------------------------------------------------------

export async function signUpWithEmail(email: string, password: string): Promise<User> {
  const { user } = await createUserWithEmailAndPassword(auth, email, password);
  // Auth created the account, so this is a sign-up: record it now, before the doc write,
  // so a doc-write failure or AuthContext's heal winning the race cannot lose it.
  adoptPreAuthEvents(user.uid);
  track('signup_completed', { method: 'email' });
  // Force a token refresh so Firestore security rules recognise the new uid
  // before we attempt to write the user document.
  await user.getIdToken(true);
  await createUserDocument(user);
  return user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const { user } = await signInWithEmailAndPassword(auth, email, password);
  // Safety net: create the user doc if it's missing (e.g. signup doc creation
  // failed due to token propagation). This is a no-op if the doc already exists.
  // Usage events: an email sign-in is never a new account, so the device's pre-auth
  // events (someone's abandoned sign-up) are dropped.
  dropPreAuthEvents();
  await createUserDocument(user);
  return user;
}

export async function resetPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email);
}

/** Send a verification email to the currently signed-in user. */
export async function sendVerificationEmail(): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('No authenticated user');
  await sendEmailVerification(currentUser);
}

/**
 * OAuth sign-in: Firebase Auth's new-user signal decides (not createUserDocument's result,
 * which AuthContext's heal can pre-empt). A new account adopts the pre-auth events and
 * records the sign-up; an existing one drops them.
 */
function recordOAuthSignIn(result: UserCredential, method: 'google' | 'apple'): void {
  const uid = result.user.uid;
  if (getAdditionalUserInfo(result)?.isNewUser === true) {
    adoptPreAuthEvents(uid);
    track('signup_completed', { method });
  } else {
    dropPreAuthEvents();
  }
}

// ---------------------------------------------------------------------------
// Google Sign-In
// Uses Firebase credential built from an ID token obtained via expo-auth-session.
// Pass the idToken returned by the Google OAuth flow.
// ---------------------------------------------------------------------------

export async function signInWithGoogleCredential(idToken: string): Promise<User> {
  const credential = GoogleAuthProvider.credential(idToken);
  const result = await signInWithCredential(auth, credential);
  // Ensure the Firestore user doc exists. NOT gated on isNewUser: the modular
  // SDK's UserCredential has no `additionalUserInfo` property (that data is only
  // reachable via getAdditionalUserInfo), so the old gate never fired and Google
  // accounts never got a doc. createUserDocument is a no-op if it already exists.
  // Usage events, by contrast, DO use isNewUser (through getAdditionalUserInfo).
  recordOAuthSignIn(result, 'google');
  await createUserDocument(result.user);
  return result.user;
}

// ---------------------------------------------------------------------------
// Apple Sign-In
// Pass the identityToken returned by expo-apple-authentication. The app asks
// Apple for the email scope only; it never collects or stores a name.
// ---------------------------------------------------------------------------

export async function signInWithAppleCredential(identityToken: string): Promise<User> {
  const provider = new OAuthProvider('apple.com');
  const credential = provider.credential({ idToken: identityToken });
  const result = await signInWithCredential(auth, credential);

  // Ensure the Firestore user doc exists. NOT gated on isNewUser: the modular
  // SDK's UserCredential has no `additionalUserInfo` property, so the old gate
  // never fired and Apple accounts never got a doc. No-op if it already exists.
  // Usage events, by contrast, DO use isNewUser (through getAdditionalUserInfo).
  recordOAuthSignIn(result, 'apple');
  await createUserDocument(result.user);

  return result.user;
}

// ---------------------------------------------------------------------------
// Account linking (Tier B)
// Adds an OAuth provider to the ALREADY signed-in user. Under the project's
// one-account-per-email + email-enumeration-protection config this is the only
// reliable linking primitive (see firebase-auth-linking-constraints memory).
// Email/password linking is intentionally unsupported (no add-password flow).
// Linking sets no profile name; the app does not use one.
// ---------------------------------------------------------------------------

export async function linkGoogleCredential(idToken: string): Promise<User> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('No authenticated user');
  const credential = GoogleAuthProvider.credential(idToken);
  const result = await linkWithCredential(currentUser, credential);
  return result.user;
}

export async function linkAppleCredential(identityToken: string): Promise<User> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('No authenticated user');
  const provider = new OAuthProvider('apple.com');
  const credential = provider.credential({ idToken: identityToken });
  const result = await linkWithCredential(currentUser, credential);
  return result.user;
}

// ---------------------------------------------------------------------------
// Sign out
// ---------------------------------------------------------------------------

export async function firebaseSignOut(): Promise<void> {
  await signOut(auth);
}

// ---------------------------------------------------------------------------
// Profile management
// ---------------------------------------------------------------------------

/**
 * Change the current user's password.
 * May throw auth/requires-recent-login if the session is too old.
 */
export async function updateUserPassword(newPassword: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('No authenticated user');

  await updatePassword(currentUser, newPassword);
}

/**
 * Re-authenticate the current user with email + password.
 * Call this before sensitive operations (email change, password change, delete).
 */
export async function reauthenticateUser(email: string, password: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('No authenticated user');

  const credential = EmailAuthProvider.credential(email, password);
  await reauthenticateWithCredential(currentUser, credential);
}

/**
 * Delete the current Firebase Auth user.
 * Firestore data deletion is handled by the deleteUserData Cloud Function.
 */
export async function deleteCurrentUser(): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('No authenticated user');

  await deleteUser(currentUser);
}

// ---------------------------------------------------------------------------
// Profile Stats
// ---------------------------------------------------------------------------

/** Update the user's preferred currency code. */
export async function updateUserCurrency(uid: string, currencyCode: string): Promise<void> {
  const userRef = doc(db, 'users', uid);
  await updateDoc(userRef, { currency: currencyCode });
}

/** Set proSince timestamp on the user document (only if not already set). */
export async function setProSince(uid: string): Promise<void> {
  const userRef = doc(db, 'users', uid);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(userRef);
    if (snapshot.exists() && !snapshot.data().proSince) {
      transaction.update(userRef, { proSince: serverTimestamp() });
    }
  });
}

/**
 * Record which paywall trigger sold Pro (fire-and-forget; a lost write is
 * accepted). Unlike setProSince this always overwrites, so a later purchase
 * replaces the earlier trigger. Errors are swallowed and warned.
 */
export async function setProTrigger(uid: string, trigger: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      proTrigger: trigger,
      proTriggerAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('[firestore] setProTrigger failed', err);
  }
}

/**
 * Record that the user opened the sample game (fire-and-forget; a lost write is
 * accepted). Errors are swallowed and warned.
 */
export async function markSampleOpened(uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), { sampleOpenedAt: serverTimestamp() });
  } catch (err) {
    console.warn('[firestore] markSampleOpened failed', err);
  }
}

// ---------------------------------------------------------------------------
// Game Sync — Firestore CRUD for /users/{uid}/games/{gameId}
// ---------------------------------------------------------------------------

/**
 * Write a game to Firestore under /users/{uid}/games/{gameId}.
 * Uses setDoc with merge so partial updates don't overwrite unrelated fields.
 * Settlement cache is excluded — it's ephemeral and re-fetchable on demand.
 * Adds syncedAt server timestamp for last-write-wins conflict resolution.
 */
export async function saveGameToFirestore(uid: string, game: Game): Promise<void> {
  // A copy whose stored lists were missing would replace the intact remote lists with
  // []. Resolve without writing, so the caller releases its pending marker and nothing
  // retries; the merge replaces the local copy with the remote one (ultra review 3.2).
  if (game.listsRepaired) {
    console.warn('saveGameToFirestore: skipped a game repaired from damaged storage');
    return;
  }
  const gameRef = doc(db, 'users', uid, 'games', game.id);
  // Exclude ephemeral cache fields that don't belong in remote storage
  const { cachedSettlements, transactionHash, syncedAt: _syncedAt, serverKnown: _serverKnown, ...gameData } = game;
  // Firestore rejects `undefined` values — strip them recursively
  // (e.g. completedAt on active games/players, optional fields on new objects)
  await setDoc(gameRef, { ...stripUndefined(withLegacyPayment(gameData)), syncedAt: serverTimestamp() }, { merge: true });
}

/** Recursively remove keys with `undefined` values from an object/array. */
function stripUndefined(obj: any): any {
  if (Array.isArray(obj)) {
    return obj.map(stripUndefined);
  }
  if (obj !== null && typeof obj === 'object' && !(obj instanceof Date)) {
    const clean: Record<string, any> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (value !== undefined) {
        clean[key] = stripUndefined(value);
      }
    }
    return clean;
  }
  return obj;
}

/**
 * Delete a game document from Firestore.
 */
export async function deleteGameFromFirestore(uid: string, gameId: string): Promise<void> {
  const gameRef = doc(db, 'users', uid, 'games', gameId);
  await deleteDoc(gameRef);
}

/**
 * Whether the signed-in account has been deleted server-side. Used after the delete
 * callable fails, to tell "the delete landed anyway" from "it never ran".
 * true: reload says the user is gone; false: reload succeeded; undefined: no current
 * user, or any other error (offline, etc.), so we cannot tell.
 */
export async function isAccountGone(): Promise<boolean | undefined> {
  const current = auth.currentUser;
  if (!current) return undefined;
  try {
    await current.reload();
    return false;
  } catch (err: any) {
    const code = err?.code;
    if (code === 'auth/user-not-found' || code === 'auth/user-token-expired') return true;
    return undefined;
  }
}

function abortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Resolve with the first snapshot that came from the server (bug-576).
 *
 * One-shot reads fail right after a reconnect: getDocs resolves an empty
 * fromCache snapshot offline and getDoc rejects 'unavailable'. A short-lived
 * listener instead waits for the SDK's own reconnect. Cache snapshots are
 * ignored. Rejects on a listener error, or with an AbortError when `signal`
 * aborts (also when it is already aborted, without subscribing). The listener
 * is unsubscribed exactly once in every case.
 */
export function waitForServerSnapshot(ref: DocumentReference, signal?: AbortSignal): Promise<DocumentSnapshot>;
export function waitForServerSnapshot(ref: Query, signal?: AbortSignal): Promise<QuerySnapshot>;
export function waitForServerSnapshot(
  ref: DocumentReference | Query,
  signal?: AbortSignal,
): Promise<DocumentSnapshot | QuerySnapshot> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let done = false;
    let unsubscribe: (() => void) | undefined;
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      unsubscribe?.();
      settle();
    };
    const onAbort = () => finish(() => reject(abortError()));
    const next = (snap: DocumentSnapshot | QuerySnapshot) => {
      if (snap.metadata.fromCache) return;
      finish(() => resolve(snap));
    };
    const error = (err: unknown) => finish(() => reject(err));
    unsubscribe = (onSnapshot as any)(ref, { includeMetadataChanges: true }, next, error);
    // A snapshot or error delivered synchronously during subscribe settled
    // before `unsubscribe` was assigned; release the listener now.
    if (done) {
      unsubscribe?.();
      return;
    }
    signal?.addEventListener('abort', onAbort);
  });
}

let restartInFlight: Promise<void> | null = null;

/**
 * Turn Firestore's network off and on to cut its stream retry wait short.
 *
 * After a connection loss the watch and write streams retry on a backoff
 * (1 s x 1.5^n, capped at 60 s, +-50% jitter), and React Native has no
 * connectivity monitor to reset it, so games took 10-44 s to load after a
 * reconnect. Re-enabling calls `inhibitBackoff()` on both streams and restarts
 * them at once. Live listeners re-send their targets, and queued writes resend
 * from the local mutation queue. Unacknowledged writes are resent too, and an
 * `increment()` is not safe to resend, so only call this when the connection
 * is actually stuck (GameContext waits for a server answer first).
 * Transactions run over Datastore RPCs, not these streams, so a restart does
 * not touch them.
 *
 * Only one restart runs at a time: a call made while one is running gets the
 * same promise. `enableNetwork` always runs, and this never rejects.
 */
export function restartFirestoreNetwork(): Promise<void> {
  if (restartInFlight) return restartInFlight;
  restartInFlight = (async () => {
    try {
      try {
        await disableNetwork(db);
      } finally {
        await enableNetwork(db);
      }
    } catch (err) {
      if (__DEV__) console.warn('[firestore] network restart failed', err);
    } finally {
      restartInFlight = null;
    }
  })();
  return restartInFlight;
}

/**
 * restartFirestoreNetwork, but only when no write is waiting for the server, so the restart
 * has nothing to resend (an `increment()` resent would double-count). waitForPendingWrites
 * resolves at once when the local mutation queue is empty (SDK:
 * syncEngineRegisterPendingWritesCallback, "Trigger the callback right away if there is no
 * pending writes"); a queued write keeps it open, and `waitMs` bounds the wait. Resolves true
 * when it restarted. For a connection that was live all along (a foreground return), where
 * "no server answer yet" cannot tell a slow connection from a stuck one.
 * Trade-off: an edit made in the first second after the return is queued behind the stuck
 * stream and blocks the restart, so that case still waits out Firestore's own backoff. A write
 * issued between this check and disableNetwork could still be cut and resent; that window is a
 * few event-loop turns.
 */
export async function restartFirestoreNetworkIfIdle(waitMs = 250): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const idle = await Promise.race([
    waitForPendingWrites(db).then(() => true, () => false),
    new Promise<boolean>(resolve => {
      timer = setTimeout(() => resolve(false), waitMs);
    }),
  ]);
  if (timer) clearTimeout(timer);
  if (!idle) return false;
  await restartFirestoreNetwork();
  return true;
}

/**
 * Fetch all games for a user from Firestore, waiting for a server snapshot
 * (a cache-only answer is never treated as the remote list; bug-576).
 * Converts Firestore Timestamps back to JS Dates.
 */
export async function fetchGamesFromFirestore(uid: string, signal?: AbortSignal): Promise<Game[]> {
  const gamesRef = collection(db, 'users', uid, 'games');
  const snapshot = await waitForServerSnapshot(gamesRef, signal);
  return snapshot.docs.map(docSnap => deserializeFirestoreGame(docSnap.data()));
}

/** Convert a Firestore document (with Timestamps) back to a typed Game. */
export function deserializeFirestoreGame(data: Record<string, any>): Game {
  const toDate = (v: any): Date => (v?.toDate ? v.toDate() : new Date(v));
  const toOptDate = (v: any): Date | undefined => (v ? toDate(v) : undefined);

  return {
    id: data.id,
    name: data.name,
    date: toDate(data.date),
    status: data.status,
    players: (data.players ?? []).map((p: any) => withSynthesizedMethods({
      id: p.id,
      name: p.name,
      completedAt: toOptDate(p.completedAt),
      preferredPayment: p.preferredPayment,
      methods: p.methods,
      defaultMethod: p.defaultMethod,
      savedPlayerId: p.savedPlayerId,
    })),
    transactions: (data.transactions ?? []).map((t: any) => ({
      ...t,
      timestamp: toDate(t.timestamp),
    })),
    createdAt: toDate(data.createdAt),
    activity: Array.isArray(data.activity)
      ? data.activity.map((e: any) => ({ ...e, at: toDate(e.at) }))
      : undefined,
    syncedAt: toOptDate(data.syncedAt),
    cashUnit: data.cashUnit,
    imbalanceTolerance: data.imbalanceTolerance,
    currency: data.currency,
    settlementMode: data.settlementMode,
    bankerPlayerId: data.bankerPlayerId,
    statsCounted: data.statsCounted,
    reopened: data.reopened,
    defaultBuyIn: data.defaultBuyIn,
    shareId: data.shareId,
    shareAcked: data.shareAcked,
  };
}

// ---------------------------------------------------------------------------
// Cloud Functions
// ---------------------------------------------------------------------------

/**
 * Call the deleteUserData Cloud Function which recursively deletes all
 * Firestore data under /users/{uid} and then deletes the Auth user.
 *
 * TODO Phase 1B: Deploy the Cloud Function (see functions/src/index.ts)
 * before calling this in production.
 */
export async function callDeleteUserData(): Promise<void> {
  const deleteUserData = httpsCallable(firebaseFunctions, 'deleteUserData');
  await deleteUserData({ appVersion: Constants.expoConfig?.version ?? 'unknown', platform: Platform.OS });
}

/** Call the submitReport Cloud Function (in-app bug / feature report). */
export async function callSubmitReport(data: unknown): Promise<unknown> {
  const submitReport = httpsCallable(firebaseFunctions, 'submitReport');
  const result = await submitReport(data);
  return result.data;
}

// ---------------------------------------------------------------------------
// Offline error detection (shared by the games + saved-players sync layers)
// ---------------------------------------------------------------------------

/**
 * Returns true when the error is a known Firestore "device is offline" error.
 * Expected when the user has no connection; the app is offline-first so these
 * are swallowed to a debug log rather than surfaced.
 */
export function isFirestoreOfflineError(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const code = (err as any).code;
    const message = (err as any).message ?? '';
    if (code === 'unavailable') return true;
    if (typeof message === 'string' && message.includes('Could not reach Cloud Firestore backend')) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Saved Players Sync — single doc at /users/{uid}/savedPlayers/list
// ---------------------------------------------------------------------------

const SAVED_PLAYERS_DOC = 'list';

/** id -> deletedAt (epoch ms); a delete that must survive a stale-remote merge. */
type SavedPlayerTombstones = Record<string, number>;

/** The saved-players doc payload: the list plus deletion tombstones. */
export interface SavedPlayersDoc {
  players: SavedPlayer[];
  tombstones: SavedPlayerTombstones;
}

/**
 * Write the full saved-players list (and deletion tombstones) to
 * /users/{uid}/savedPlayers/list. Tombstones let a delete survive the offline-first
 * union merge — see savedPlayersService.unionMerge.
 */
export async function saveSavedPlayersToFirestore(
  uid: string,
  players: SavedPlayer[],
  tombstones: SavedPlayerTombstones = {},
): Promise<void> {
  const ref = doc(db, 'users', uid, 'savedPlayers', SAVED_PLAYERS_DOC);
  await setDoc(ref, { players: stripUndefined(players), tombstones, syncedAt: serverTimestamp() });
}

/**
 * Fetch the saved-players doc from the server (empty list + no tombstones when the
 * server confirms the doc is missing). Waits for a server snapshot (bug-576).
 */
export async function fetchSavedPlayersFromFirestore(
  uid: string,
  signal?: AbortSignal,
): Promise<SavedPlayersDoc> {
  const ref = doc(db, 'users', uid, 'savedPlayers', SAVED_PLAYERS_DOC);
  const snap = await waitForServerSnapshot(ref, signal);
  const data = snap.exists() ? snap.data() : undefined;
  if (!data) return { players: [], tombstones: {} };
  const players = Array.isArray(data.players) ? (data.players as SavedPlayer[]) : [];
  const tombstones =
    data.tombstones && typeof data.tombstones === 'object' && !Array.isArray(data.tombstones)
      ? (data.tombstones as SavedPlayerTombstones)
      : {};
  return { players, tombstones };
}

/**
 * Writes one usage event batch to /users/{uid}/events/{batchId}. Registered with
 * `registerUsageSender`; the create-only rule refuses a second write of the same id.
 */
export const writeUsageEventBatch: UsageSender = (uid, batch, meta) => {
  // R7: a sign-out flush can keep looping after firebaseSignOut. The rules would then refuse with
  // permission-denied, which the logger counts as delivered and deletes. Reject retryably instead
  // so the batch stays queued until its own uid signs in again.
  if (auth.currentUser?.uid !== uid) return Promise.reject({ code: 'unavailable' });
  return setDoc(
    doc(db, 'users', uid, 'events', batch.batchId),
    toBatchDoc(batch, meta, serverTimestamp()),
  );
};
