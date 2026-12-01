export interface AccountDeletionDeps {
  /** Stop the live user-doc listener and block its heal (AuthContext.beginAccountDeletion). */
  begin: () => void;
  callDelete: () => Promise<unknown>;
  signOut: () => Promise<void>;
  purge: (uid: string) => Promise<void>;
  /** The callable failed; the account still exists (AuthContext.cancelAccountDeletion). */
  cancel: () => void;
}

/**
 * Deletes the account in the order that keeps it deleted: the user-doc listener is stopped
 * before the server delete (it would recreate the doc), and the device purge runs after
 * sign-out so no context rewrites a per-uid key afterwards. A callable failure cancels the
 * deletion and rethrows; a purge failure is only logged.
 */
export async function runAccountDeletion(
  uid: string | undefined,
  deps: AccountDeletionDeps,
): Promise<void> {
  deps.begin();
  try {
    await deps.callDelete();
  } catch (err) {
    deps.cancel();
    throw err;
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
