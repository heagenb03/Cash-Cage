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
