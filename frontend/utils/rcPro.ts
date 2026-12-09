/**
 * How long sign-in waits for RevenueCat before treating the account as "not Pro from
 * RevenueCat" so tierKnown can settle (a call that never returns would otherwise hide the
 * upgrade card for good). A later real answer still replaces it.
 */
export const RC_TIER_TIMEOUT_MS = 10_000;

/** A RevenueCat Pro answer tagged with the account it was fetched for. */
export interface RcPro {
  uid: string;
  isPro: boolean;
}

/** RevenueCat's answer counts only for the account it was fetched for. */
export function rcProFor(rc: RcPro | null, currentUid: string | undefined): boolean {
  return rc != null && rc.uid === currentUid && rc.isPro;
}

/**
 * A fetched answer may be stored only if the same account is still signed in AND the SDK
 * is logged in as that account (a failed logIn leaves it on the previous or anonymous id).
 */
export function shouldCommitRc(
  fetchedForUid: string,
  signedInUid: string | undefined,
  sdkAppUserId: string | null,
): boolean {
  return fetchedForUid === signedInUid && sdkAppUserId === fetchedForUid;
}

export interface TierKnownInput {
  isPro: boolean;
  uid: string | undefined;
  rcPro: RcPro | null;
  userDocUid: string | null;
  cachedTierUid: string | undefined;
  userDocSettledUid: string | null;
}

/**
 * Whether the signed-in account's tier is known. Paid tier is the Firestore tier OR
 * RevenueCat, so it is known only once BOTH sides have answered for this uid (or Pro is
 * already proven). False means "don't know yet".
 */
export function tierKnownFor(i: TierKnownInput): boolean {
  if (i.isPro) return true;
  if (i.uid == null || i.rcPro?.uid !== i.uid) return false;
  return i.userDocUid === i.uid || i.cachedTierUid === i.uid || i.userDocSettledUid === i.uid;
}
