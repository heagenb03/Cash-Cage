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
  /**
   * The callable failed and `accountGone` could not tell. AuthContext remembers the uid and
   * settles it with `resolveUnfinishedDeletion` once the device is online
   * (AuthContext.markAccountDeletionUnresolved).
   */
  unresolved: () => void;
}

/** Asks `accountGone`, counting a throw as "cannot tell". */
async function askAccountGone(accountGone: () => Promise<boolean | undefined>): Promise<boolean | undefined> {
  try {
    return await accountGone();
  } catch {
    return undefined;
  }
}

/** Sign out, then purge; a purge failure is only logged. */
export async function finishDeletion(
  uid: string | undefined,
  deps: Pick<AccountDeletionDeps, 'signOut' | 'purge'>,
): Promise<void> {
  await deps.signOut();
  if (uid) {
    try {
      await deps.purge(uid);
    } catch (purgeErr) {
      console.warn('Failed to clear local account data:', purgeErr);
    }
  }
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
 * - undefined, or accountGone throws: cannot tell, so report `unresolved` and rethrow
 *   without cancelling. Healing stays blocked (it could recreate a deleted doc) and nothing
 *   is signed out or purged until `resolveUnfinishedDeletion` gets an answer once online,
 *   or the next sign-in or sign-out resets the flags.
 */
export async function runAccountDeletion(
  uid: string | undefined,
  deps: AccountDeletionDeps,
): Promise<void> {
  deps.begin();
  try {
    await deps.callDelete();
  } catch (err) {
    const gone = await askAccountGone(deps.accountGone);
    if (gone === false) deps.cancel();
    if (gone === undefined) deps.unresolved();
    if (gone !== true) throw err;
  }
  await finishDeletion(uid, deps);
}

/**
 * Settles a deletion that ended with "cannot tell" (see runAccountDeletion), once the device
 * is back online: gone → sign out and purge; exists → cancel (listener and heal back on);
 * still cannot tell → nothing, try again on the next reconnect.
 */
export async function resolveUnfinishedDeletion(
  uid: string,
  deps: Pick<AccountDeletionDeps, 'accountGone' | 'cancel' | 'signOut' | 'purge'>,
): Promise<'gone' | 'exists' | 'unknown'> {
  const gone = await askAccountGone(deps.accountGone);
  if (gone === true) {
    await finishDeletion(uid, deps);
    return 'gone';
  }
  if (gone === false) {
    deps.cancel();
    return 'exists';
  }
  return 'unknown';
}

/** Waits before each re-ask of "is this account gone" after a refused heal (ms). */
export const GONE_RECHECK_DELAYS_MS = [2000, 5000, 15000, 30000, 60000] as const;

/**
 * Re-asks `accountGone` once per delay (sleeping first). `stillCurrent` is checked after each
 * sleep and before the ask: false returns `undefined` at once (the account was switched away).
 * Returns `true` as soon as an answer is `true`, else the last answer; a throw counts as
 * `undefined`.
 */
export async function askGoneWithBackoff(
  accountGone: () => Promise<boolean | undefined>,
  opts: {
    delaysMs?: readonly number[];
    sleep?: (ms: number) => Promise<void>;
    stillCurrent: () => boolean;
  },
): Promise<boolean | undefined> {
  const delays = opts.delaysMs ?? GONE_RECHECK_DELAYS_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let last: boolean | undefined;
  for (const delay of delays) {
    await sleep(delay);
    if (!opts.stillCurrent()) return undefined;
    last = await askAccountGone(accountGone);
    if (last === true) return true;
  }
  return last;
}
