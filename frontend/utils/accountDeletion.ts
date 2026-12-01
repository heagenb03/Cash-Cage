export interface AccountDeletionDeps {
  /** Stop the live user-doc listener and block its heal (AuthContext.beginAccountDeletion). */
  begin: () => void;
  callDelete: () => Promise<unknown>;
  signOut: () => Promise<void>;
  purge: (uid: string) => Promise<void>;
  /** The callable failed; the account still exists (AuthContext.cancelAccountDeletion). */
  cancel: () => void;
  /**
   * After a callable failure: true = the account is confirmed gone (the server delete
   * landed anyway), false = it still exists, undefined = cannot tell (firebaseService.isAccountGone).
   */
  accountGone: () => Promise<boolean | undefined>;
}

/**
 * Deletes the account in the order that keeps it deleted: the user-doc listener is stopped
 * before the server delete (it would recreate the doc), and the device purge runs after
 * sign-out so no context rewrites a per-uid key afterwards. A purge failure is only logged.
 *
 * A callable failure asks `accountGone` (the server delete may have landed before the call
 * failed, e.g. a timeout):
 * - true: the account is gone, so finish as a success (sign out, purge, no rethrow).
 * - false: it still exists, so cancel the deletion (listener and heal back on) and rethrow.
 * - undefined, or accountGone throws: cannot tell, so rethrow without cancelling. Healing
 *   stays blocked (it could recreate a deleted doc) until the next sign-in or sign-out
 *   resets the flags; nothing is signed out or purged.
 */
export async function runAccountDeletion(
  uid: string | undefined,
  deps: AccountDeletionDeps,
): Promise<void> {
  deps.begin();
  try {
    await deps.callDelete();
  } catch (err) {
    let gone: boolean | undefined;
    try {
      gone = await deps.accountGone();
    } catch {
      gone = undefined;
    }
    if (gone !== true) {
      if (gone === false) deps.cancel();
      throw err;
    }
  }
  await deps.signOut();
  if (uid) {
    try {
      await deps.purge(uid);
    } catch (purgeErr) {
      console.warn('Failed to clear local account data:', purgeErr);
    }
  }
}
