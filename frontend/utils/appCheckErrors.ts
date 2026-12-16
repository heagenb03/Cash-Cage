export const APPCHECK_SIGNIN_MESSAGE =
  "Couldn't verify this device. Check your connection and try again, or update Cash Cage.";

export const APPCHECK_UPDATE_MESSAGE =
  "Couldn't verify this version of Cash Cage. Update it from the App Store and try again.";

/** Auth refusals for a missing/invalid App Check token carry an `auth/...app-check...` code. */
export function isAuthAppCheckError(code: string): boolean {
  return code.startsWith('auth/') && code.includes('app-check');
}

/**
 * The callables (submitReport, deleteUserData) throw `failed-precondition` only when App Check
 * enforcement refuses the call; no other path in them uses that code.
 */
export function isCallableAppCheckRefusal(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'functions/failed-precondition';
}
