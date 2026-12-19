import React, { createContext, useContext, useState, useEffect, useRef, useCallback, ReactNode } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { auth, db, firebaseSignOut, createUserDocument, isAccountGone } from '@/services/firebaseService';
import { purgeAccountLocalData } from '@/services/accountKeys';
import { bindUsageUser, discardUsageEvents, flushUsageEvents } from '@/services/usageEvents';
import { clearSignupFromShare } from '@/services/pendingShare';
import { useOptionalNetwork } from '@/contexts/NetworkContext';
import { askGoneWithBackoff, finishDeletion, resolveUnfinishedDeletion } from '@/utils/accountDeletion';
import {
  initializePurchases,
  loginPurchases,
  logoutPurchases,
  getIsPro,
  getAppUserId,
} from '@/services/revenueCatService';
import { isTrialActive, getTrialDaysRemaining } from '@/utils/trialUtils';
import { deriveLapsed } from './authDerivations';
import { RC_TIER_TIMEOUT_MS, RcPro, rcProFor, shouldCommitRc, tierKnownFor } from '@/utils/rcPro';
import { fetchUserDocFor, UserDocFetchOutcome } from '@/services/userDocFetch';
import {
  effectiveTierDoc,
  readTierCache,
  tierSnapshotOf,
  writeTierCache,
  TierSnapshot,
} from '@/services/tierCache';

// Initialize RevenueCat once when this module loads
initializePurchases();

// ---------------------------------------------------------------------------
// DEV OVERRIDE — remove this block once RevenueCat is fully integrated
// Set to true to bypass subscription checks during testing.
// ---------------------------------------------------------------------------
const DEV_FORCE_PRO = __DEV__ && false;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Tier = 'free' | 'pro';

interface UserDocument {
  email: string;
  photoURL: string | null;
  tier: Tier;
  totalGamesPlayed?: number;
  totalMoneyTracked?: number;
  totalPlayersHosted?: number;
  biggestPot?: number;
  proSince?: Date | null;
  trialEndsAt?: Date | null;
  createdAt?: Date | null;
  currency?: string;
  defaultCashUnit?: number;
  defaultSettlementMode?: 'optimal' | 'banker';
  defaultTolerance?: number;
  /** Default buy-in for new games (native currency units). Undefined or 0 = off. */
  defaultBuyIn?: number;
  /** Server timestamp set the first time the sample game is opened. */
  sampleOpenedAt?: unknown;
}

interface AuthContextType {
  /** Firebase Auth user — null if signed out */
  user: User | null;
  /** Whether the current user's email is verified (reactive; survives reload()). */
  emailVerified: boolean;
  /** reload() the current user and refresh emailVerified. Never throws; returns the resulting verified state. */
  refreshVerification: () => Promise<boolean>;
  /** reload() the current user so newly linked providers appear in user.providerData. Never throws. */
  reloadUser: () => Promise<void>;
  /** Firestore user document (tier, email, trial, counters, etc.) */
  userDoc: UserDocument | null;
  /**
   * The uid whose EXISTING Firestore doc is in `userDoc`, or null. Compare it with
   * `user.uid` before trusting `userDoc` as a source of truth: right after an account
   * switch `userDoc` can still hold the previous account's data.
   */
  userDocUid: string | null;
  /**
   * The uid whose user-doc fetch has FINISHED in any way: loaded, missing, offline or
   * failed. Read-only screens use it to stop waiting; it is never a data source.
   */
  userDocSettledUid: string | null;
  /** True until onAuthStateChanged fires for the first time — show splash, not auth screens */
  isLoading: boolean;
  /** Whether the user has a Pro subscription (Firestore tier OR RevenueCat entitlement OR active trial) */
  isPro: boolean;
  /** Whether the user is currently on a free trial (not paid Pro) */
  isTrialing: boolean;
  /** Number of full days remaining in the trial (0 if expired/not on trial) */
  trialDaysRemaining: number;
  /** Whether the user had a trial that has now expired (and they haven't upgraded) */
  trialExpired: boolean;
  /** Had a paid subscription that is no longer active (distinct from an expired trial). */
  lapsed: boolean;
  /**
   * When this account was created. Comes from the live doc, or from this account's
   * device copy while the doc has not arrived (offline cold start).
   */
  accountCreatedAt: Date | null;
  signOut: () => Promise<void>;
  /**
   * Call right before the delete-account callable: stops the live user-doc listener and
   * blocks the missing-doc heal, so the server-side delete is not undone by a recreate.
   */
  beginAccountDeletion: () => void;
  /** The callable failed and the account still exists: resume the listener and healing. */
  cancelAccountDeletion: () => void;
  /**
   * The callable failed and we could not tell whether the account is gone (offline). Once
   * the device is online, ask again: gone → sign out and purge; exists → cancel. A new
   * sign-in, sign-out or deletion attempt drops the marker.
   */
  markAccountDeletionUnresolved: (uid: string) => void;
  /**
   * Whether this account's tier is known: a live or cached tier doc for the signed-in uid,
   * a settled doc fetch, or Pro already proven. False means "don't know yet", so a gate must
   * not lock a feature on it.
   */
  tierKnown: boolean;
  /**
   * Re-fetch RevenueCat entitlements (e.g., after a purchase or restore). Pass
   * `knownPro` true when the purchase or restore result already shows Pro: Pro then
   * shows at once, and a slow or stale "not Pro" from this refresh cannot remove it.
   */
  refreshEntitlements: (knownPro?: boolean) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [userDoc, setUserDoc] = useState<UserDocument | null>(null);
  const [userDocUid, setUserDocUid] = useState<string | null>(null);
  const [userDocSettledUid, setUserDocSettledUid] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  // RevenueCat's answer, tagged with the uid it was fetched for.
  const [rcPro, setRcPro] = useState<RcPro | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  // This account's device copy of the tier fields, used only until a live doc arrives.
  const [cachedTier, setCachedTierState] = useState<{ uid: string; snap: TierSnapshot } | null>(null);
  // The uid a real "no doc" answer (missing or error) came for. The copy is read in
  // parallel with the doc fetch, so a late read must not resurrect it after that answer.
  const noDocUidRef = useRef<string | null>(null);
  const clearCachedTierFor = (uid: string | null): void => {
    noDocUidRef.current = uid;
    setCachedTierState(null);
  };

  const applyFetchedUserDoc = (uid: string, outcome: UserDocFetchOutcome): void => {
    switch (outcome.kind) {
      case 'found': {
        const data = outcome.data as any;
        const converted = {
          ...data,
          proSince: data.proSince?.toDate?.() ?? data.proSince ?? null,
          trialEndsAt: data.trialEndsAt?.toDate?.() ?? data.trialEndsAt ?? null,
          createdAt: data.createdAt?.toDate?.() ?? data.createdAt ?? null,
        } as UserDocument;
        setUserDoc(converted);
        void writeTierCache(uid, tierSnapshotOf(converted));
        setUserDocUid(uid);
        setUserDocSettledUid(uid);
        return;
      }
      case 'missing':
        clearCachedTierFor(uid);
        setUserDoc(null);
        setUserDocUid(null);
        setUserDocSettledUid(uid);
        return;
      case 'offline':
        // Device is offline — skip silently. Do NOT clear userDoc: preserve any previously
        // loaded data so Pro/trial state stays accurate while offline.
        console.debug('AuthContext: skipping user doc fetch — device offline');
        setUserDocSettledUid(uid);
        return;
      case 'error':
        console.error('AuthContext: failed to fetch user doc', outcome.error);
        clearCachedTierFor(uid);
        setUserDoc(null);
        setUserDocUid(null);
        setUserDocSettledUid(uid);
        return;
    }
  };

  const fetchUserDoc = (uid: string): Promise<void> =>
    fetchUserDocFor(uid, {
      read: u => getDoc(doc(db, 'users', u)) as any,
      isCurrent: u => auth.currentUser?.uid === u,
      wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
      apply: applyFetchedUserDoc,
    });

  // Every exit leaves an answer for `uid` while it is still the signed-in user, so
  // tierKnown can never wedge false for a signed-in account. A RevenueCat call that has not
  // settled after RC_TIER_TIMEOUT_MS counts as "not Pro from RC" (and lets sign-in finish);
  // the real answer replaces it when it arrives. `prepare` (the SDK logIn) is timed too.
  // Only the most recently started fetch may commit: an older call that answers late (a
  // sign-in call left pending by the timeout) must not overwrite a newer refresh's answer.
  const rcFetchGenRef = useRef(0);
  // `proFloor` is a Pro answer already known for this uid (a purchase result): the
  // fetch can confirm it but never commit "not Pro" over it.
  const fetchRcEntitlements = (
    uid: string,
    prepare?: () => Promise<void>,
    proFloor = false,
  ): Promise<void> => {
    const gen = ++rcFetchGenRef.current;
    const isLatest = () => rcFetchGenRef.current === gen;
    const work = (async (): Promise<RcPro> => {
      let answer: RcPro = { uid, isPro: false };
      try {
        if (prepare) await prepare();
        const proStatus = await getIsPro();
        const appUserId = await getAppUserId();
        // Commit the real answer only while this account is signed in and the SDK is logged in
        // as it; a failed logIn leaves the SDK on someone else, which is not Pro from RC.
        if (shouldCommitRc(uid, auth.currentUser?.uid, appUserId)) {
          answer = { uid, isPro: proStatus };
        }
      } catch (err) {
        console.error('AuthContext: failed to fetch RC entitlements', err);
      }
      return answer;
    })();
    return new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        console.warn('AuthContext: RevenueCat did not answer in time; treating as not Pro for now');
        if (isLatest() && auth.currentUser?.uid === uid) {
          setRcPro(prev => (prev?.uid === uid ? prev : { uid, isPro: proFloor }));
        }
        resolve();
      }, RC_TIER_TIMEOUT_MS);
      void work.then(answer => {
        clearTimeout(timer);
        if (isLatest() && auth.currentUser?.uid === uid) {
          setRcPro({ uid, isPro: answer.isPro || proFloor });
        }
        resolve();
      });
    });
  };

  // Live subscription to /users/{uid} so stat/tier/trial changes reflect in the
  // UI without an app reload. Also self-heals a missing doc — e.g. an OAuth
  // account that never got one, or a brand-new user whose creation write has not
  // landed yet. Kept in refs so the onAuthStateChanged listener can tear it down.
  const userDocUnsubRef = useRef<null | (() => void)>(null);
  const healingRef = useRef(false);
  // True between beginAccountDeletion and cancelAccountDeletion (or sign-out).
  const deletingRef = useRef(false);
  // Uid of a deletion that ended with "cannot tell"; see markAccountDeletionUnresolved.
  const [unresolvedDeletionUid, setUnresolvedDeletionUid] = useState<string | null>(null);
  // Uid whose "is the account gone?" question could not be answered (offline) while its doc
  // was missing; settled by the reconnect effect below. Not a deletion this device began.
  const [goneCheckUid, setGoneCheckUid] = useState<string | null>(null);
  // Uid this device is wiping (or has wiped) because the account was deleted elsewhere.
  const wipingUidRef = useRef<string | null>(null);

  const applyUserDocSnapshot = (uid: string, data: any): void => {
    const converted = {
      ...data,
      proSince: data.proSince?.toDate?.() ?? data.proSince ?? null,
      trialEndsAt: data.trialEndsAt?.toDate?.() ?? data.trialEndsAt ?? null,
      createdAt: data.createdAt?.toDate?.() ?? data.createdAt ?? null,
    } as UserDocument;
    setUserDoc(converted);
    void writeTierCache(uid, tierSnapshotOf(converted));
  };

  // The signed-in user is this uid, or nobody: a null user is the SDK having signed itself
  // out after the server reported the account gone (still "ours"); a different user is not.
  const notSomeoneElse = (uid: string): boolean => {
    const cur = auth.currentUser;
    return !cur || cur.uid === uid;
  };

  // Another device deleted this account: stop the listener and block healing, sign out,
  // then purge by the captured uid (nothing may rewrite a per-uid key after the purge).
  // Once per uid. Never goes through the settings-screen sign-out confirmation.
  const wipeAccountGoneElsewhere = async (uid: string): Promise<void> => {
    if (wipingUidRef.current === uid) return;
    if (!notSomeoneElse(uid) || deletingRef.current) return;
    wipingUidRef.current = uid;
    setGoneCheckUid(null);
    // deletingRef and healingRef stay set after the SDK signs itself out (the null branch of
    // onAuthStateChanged may have reset them already); the next sign-in resets both. Intended.
    beginAccountDeletion();
    discardUsageEvents(uid);
    try {
      await finishDeletion(uid, { signOut: handleSignOut, purge: purgeAccountLocalData });
    } catch (err) {
      console.warn('AuthContext: sign-out after the account was deleted elsewhere failed', err);
    }
  };

  // The user doc is missing on the server. Ask whether the account still exists before
  // recreating the doc: a deleted account's doc must stay deleted.
  const healOrWipe = async (firebaseUser: User): Promise<void> => {
    const uid = firebaseUser.uid;
    let gone: boolean | undefined;
    try {
      gone = await isAccountGone();
    } catch {
      gone = undefined;
    }
    if (!notSomeoneElse(uid) || deletingRef.current) return;
    if (gone === true) {
      await wipeAccountGoneElsewhere(uid);
      return;
    }
    // Signed out meanwhile: nothing to heal.
    if (!auth.currentUser) return;
    if (gone === undefined) {
      // Cannot tell (offline): healingRef stays true; the reconnect effect asks again.
      setGoneCheckUid(uid);
      return;
    }
    try {
      await createUserDocument(firebaseUser);
    } catch (err: any) {
      if (err?.code === 'permission-denied') {
        // Refused: either the account is gone (rules block a deleted uid) or a token blip.
        const stillCurrent = (): boolean => {
          const cur = auth.currentUser;
          return !!cur && cur.uid === uid && !deletingRef.current;
        };
        const again = await askGoneWithBackoff(isAccountGone, { stillCurrent });
        if (again === true) {
          await wipeAccountGoneElsewhere(uid);
        } else if (stillCurrent()) {
          // Cannot tell (offline): ask again on the next reconnect. false: stop for the session.
          if (again === undefined) setGoneCheckUid(uid);
          console.error('AuthContext: heal refused and account not confirmed gone', err);
        }
        return;
      }
      healingRef.current = false;
      console.error('AuthContext: failed to create missing user doc', err);
    }
  };

  const subscribeUserDoc = (firebaseUser: User, attempt = 0): void => {
    // Tear down any previous listener before starting a new one.
    userDocUnsubRef.current?.();
    userDocUnsubRef.current = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (snapshot) => {
        if (deletingRef.current) return;
        if (snapshot.exists()) {
          healingRef.current = false;
          setGoneCheckUid(null);
          applyUserDocSnapshot(firebaseUser.uid, snapshot.data());
          setUserDocUid(firebaseUser.uid);
          setUserDocSettledUid(firebaseUser.uid);
          return;
        }
        // An empty snapshot served from the cache (Firestore raises one once it knows it is
        // offline) says nothing about the server: treat it like the 'offline' fetch outcome.
        // Absent metadata counts as server-confirmed.
        if (snapshot.metadata?.fromCache === true) {
          setUserDocSettledUid(firebaseUser.uid);
          return;
        }
        // Doc missing on the server — heal it once. The listener re-fires with the created doc.
        clearCachedTierFor(firebaseUser.uid);
        setUserDoc(null);
        setUserDocUid(null);
        setUserDocSettledUid(firebaseUser.uid);
        if (healingRef.current) return;
        healingRef.current = true;
        void healOrWipe(firebaseUser);
      },
      (err: any) => {
        // New users can briefly get permission-denied while Firebase propagates
        // the auth token to Firestore — retry the subscription with backoff.
        if (err?.code === 'permission-denied' && attempt < 4) {
          setTimeout(() => {
            if (deletingRef.current) return;
            // A different user may have signed in during the backoff; resubscribing
            // would tear down their listener.
            if (auth.currentUser?.uid !== firebaseUser.uid) return;
            subscribeUserDoc(firebaseUser, attempt + 1);
          }, 1000 * (attempt + 1));
          return;
        }
        // Offline — keep any previously loaded doc; the listener resumes on
        // reconnect. Do NOT clear userDoc.
        if (err?.code === 'unavailable') {
          setUserDocSettledUid(firebaseUser.uid);
          return;
        }
        setUserDocSettledUid(firebaseUser.uid);
        console.error('AuthContext: user doc listener error', err);
      },
    );
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setEmailVerified(firebaseUser?.emailVerified ?? false);

      if (firebaseUser) {
        noDocUidRef.current = null;
        setRcPro(null);
        // A deletion that could not tell whether the account was gone leaves both flags
        // set (accountDeletion.ts); a new sign-in starts clean so the heal works again.
        deletingRef.current = false;
        healingRef.current = false;
        setUnresolvedDeletionUid(null);
        setGoneCheckUid(null);
        if (wipingUidRef.current !== firebaseUser.uid) wipingUidRef.current = null;
        // Start (or restart) the live user-doc subscription — this is what keeps
        // stats current without a reload and heals a missing doc on any app open.
        subscribeUserDoc(firebaseUser);
        // Initial load: one-shot fetch (so we don't render past the splash with a
        // null doc) plus RC entitlements, in parallel.
        await Promise.all([
          readTierCache(firebaseUser.uid).then(snap => {
            if (
              snap &&
              auth.currentUser?.uid === firebaseUser.uid &&
              noDocUidRef.current !== firebaseUser.uid
            ) {
              setCachedTierState({ uid: firebaseUser.uid, snap });
            }
          }),
          fetchUserDoc(firebaseUser.uid),
          fetchRcEntitlements(firebaseUser.uid, () => loginPurchases(firebaseUser.uid)),
        ]);
      } else {
        // Tear down the listener and clear state on sign-out.
        userDocUnsubRef.current?.();
        userDocUnsubRef.current = null;
        healingRef.current = false;
        deletingRef.current = false;
        setUnresolvedDeletionUid(null);
        setGoneCheckUid(null);
        clearCachedTierFor(null);
        setUserDoc(null);
        setUserDocUid(null);
        setUserDocSettledUid(null);
        setRcPro(null);
        await logoutPurchases();
      }

      setIsLoading(false);
    });

    return () => {
      unsubscribe();
      userDocUnsubRef.current?.();
      userDocUnsubRef.current = null;
    };
  }, []);

  const beginAccountDeletion = (): void => {
    setUnresolvedDeletionUid(null);
    setGoneCheckUid(null);
    deletingRef.current = true;
    healingRef.current = true;
    userDocUnsubRef.current?.();
    userDocUnsubRef.current = null;
    // Drops the account's queued usage events and mutes logging until the next bind
    // (the deletion's sign-out, or cancelAccountDeletion below).
    const deleting = auth.currentUser;
    if (deleting) discardUsageEvents(deleting.uid);
  };

  const cancelAccountDeletion = (): void => {
    deletingRef.current = false;
    healingRef.current = false;
    const current = auth.currentUser;
    if (current) {
      subscribeUserDoc(current);
      // The uid did not change, so nothing else would rebind (and unmute) the logger.
      bindUsageUser(current.uid);
    }
  };

  const handleSignOut = async (): Promise<void> => {
    // Best effort, not awaited: sign-out must not wait on the network.
    void flushUsageEvents();
    await logoutPurchases();
    await firebaseSignOut();
    bindUsageUser(null);
    // Explicit sign-out only: the auth-null transition also fires on a cold start before
    // sign-up and would erase a real share flag.
    clearSignupFromShare();
    // State is cleared by the onAuthStateChanged listener above
  };

  // A deletion that ended with "cannot tell" is settled here once the device is online
  // (utils/accountDeletion.ts). Re-runs on every reconnect until it gets an answer.
  const { isOnline } = useOptionalNetwork();
  useEffect(() => {
    const uid = unresolvedDeletionUid;
    if (!uid || !isOnline) return;
    if (auth.currentUser?.uid !== uid) {
      setUnresolvedDeletionUid(null);
      return;
    }
    let cancelled = false;
    resolveUnfinishedDeletion(uid, {
      accountGone: isAccountGone,
      cancel: cancelAccountDeletion,
      signOut: handleSignOut,
      purge: purgeAccountLocalData,
    })
      .then(outcome => {
        if (cancelled || outcome === 'unknown') return;
        setUnresolvedDeletionUid(current => (current === uid ? null : current));
      })
      .catch(err => console.warn('AuthContext: unresolved deletion check failed', err));
    return () => {
      cancelled = true;
    };
    // cancelAccountDeletion / handleSignOut only touch refs, auth and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, unresolvedDeletionUid]);

  // A missing doc whose "is the account gone?" question could not be answered is settled here
  // once online. Gone → wipe; exists → resubscribe so the re-fired listener heals; still
  // cannot tell → wait for the next reconnect.
  useEffect(() => {
    const uid = goneCheckUid;
    if (!uid || !isOnline) return;
    const cur = auth.currentUser;
    if (!cur || cur.uid !== uid) {
      setGoneCheckUid(null);
      return;
    }
    let cancelled = false;
    isAccountGone()
      .catch(() => undefined)
      .then(async gone => {
        // A "gone" answer is what makes the SDK sign itself out, which clears goneCheckUid and
        // cancels this effect: never gate the wipe on `cancelled` (the wipe has its own guards).
        if (gone === true) {
          await wipeAccountGoneElsewhere(uid);
          return;
        }
        if (cancelled || deletingRef.current) return;
        const now = auth.currentUser;
        if (!now || now.uid !== uid) {
          setGoneCheckUid(current => (current === uid ? null : current));
          return;
        }
        if (gone === false) {
          setGoneCheckUid(null);
          healingRef.current = false;
          subscribeUserDoc(now);
        }
      })
      .catch(err => console.warn('AuthContext: account-gone check failed', err));
    return () => {
      cancelled = true;
    };
    // The helpers only touch refs, auth and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, goneCheckUid]);

  const refreshEntitlements = async (knownPro = false): Promise<void> => {
    if (user && knownPro) setRcPro({ uid: user.uid, isPro: true });
    if (user) await fetchRcEntitlements(user.uid, undefined, knownPro);
    // Also refresh the Firestore doc in case the webhook has already updated the tier
    if (user) {
      await fetchUserDoc(user.uid);
    }
  };

  // reload() rejects with auth/network-request-failed when offline. This is called
  // from the verify screen's AppState handler and its "I've verified" button, so it
  // must never throw — on failure it leaves emailVerified unchanged and reports the
  // last-known state, letting the screen show its offline/error state.
  const refreshVerification = useCallback(async (): Promise<boolean> => {
    const u = auth.currentUser;
    if (!u) return false;
    try {
      await u.reload();
      setEmailVerified(u.emailVerified);
      return u.emailVerified;
    } catch {
      return auth.currentUser?.emailVerified ?? false;
    }
  }, []);

  // Linking an OAuth provider does NOT fire onAuthStateChanged, so `user` keeps
  // its stale providerData. reload() mutates providerData in place; the tick bump
  // forces a provider re-render so consumers re-derive from the fresh array.
  const [, setAuthTick] = useState(0);

  const reloadUser = useCallback(async (): Promise<void> => {
    const u = auth.currentUser;
    if (!u) return;
    try {
      await u.reload();
      setAuthTick((t) => t + 1);
    } catch {
      // offline / transient — leave state unchanged
    }
  }, []);

  // Paid Pro: Firestore tier or RevenueCat entitlement
  // Tier fields come from the live doc, or this account's device copy until it arrives.
  const tierDoc = effectiveTierDoc({
    uid: user?.uid,
    liveDoc: userDoc,
    liveDocUid: userDocUid,
    cached: cachedTier,
  });
  const paidPro = tierDoc?.tier === 'pro' || rcProFor(rcPro, user?.uid);

  // Trial: only active if user is not already a paid Pro subscriber
  // Counter incremented when the trial expires mid-session to force a re-render
  const [, setTrialExpiredTick] = useState(0);
  const trialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trialEndsAt = tierDoc?.trialEndsAt ?? null;
  const isTrialing = !paidPro && isTrialActive(trialEndsAt);
  const trialDaysRemaining = getTrialDaysRemaining(trialEndsAt);

  // isPro is true if paid Pro, active trial, or dev override.
  const isPro = DEV_FORCE_PRO || paidPro || isTrialing;

  const tierKnown = tierKnownFor({
    isPro,
    uid: user?.uid,
    rcPro,
    userDocUid,
    cachedTierUid: cachedTier?.uid,
    userDocSettledUid,
  });

  // trialExpired: had a trial, it's over, and user hasn't upgraded
  const trialExpired = !isTrialing && !!trialEndsAt && !paidPro;

  // Churned subscriber vs expired trial — different copy. proSince is written once
  // (purchase AND restore paths) and never cleared, so it survives a lapse.
  const lapsed = deriveLapsed(paidPro, tierDoc?.proSince);
  const accountCreatedAt = tierDoc?.createdAt ?? null;

  // Live trial expiry: schedule a re-render when the trial expires while the app is open
  useEffect(() => {
    if (trialTimerRef.current) {
      clearTimeout(trialTimerRef.current);
      trialTimerRef.current = null;
    }

    if (trialEndsAt && isTrialing) {
      const remaining = trialEndsAt.getTime() - Date.now();
      if (remaining > 0) {
        trialTimerRef.current = setTimeout(() => {
          setTrialExpiredTick(prev => prev + 1);
        }, remaining);
      }
    }

    return () => {
      if (trialTimerRef.current) {
        clearTimeout(trialTimerRef.current);
      }
    };
  }, [trialEndsAt, isTrialing]);

  return (
    <AuthContext.Provider
      value={{
        user,
        emailVerified,
        refreshVerification,
        reloadUser,
        userDoc,
        userDocUid,
        userDocSettledUid,
        isLoading,
        isPro,
        tierKnown,
        isTrialing,
        trialDaysRemaining,
        trialExpired,
        lapsed,
        accountCreatedAt,
        signOut: handleSignOut,
        beginAccountDeletion,
        cancelAccountDeletion,
        markAccountDeletionUnresolved: setUnresolvedDeletionUid,
        refreshEntitlements,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
