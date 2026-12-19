import type { firestore } from 'firebase-admin';

/**
 * Account-deletion marker. deleteUserData writes /deletedUsers/{uid} FIRST;
 * firestore.rules then refuses client creates/updates for that uid, so a
 * signed-in device cannot re-create data while the deletion is in flight.
 * The marker holds only timestamps (no email or other fields); a Firestore
 * TTL policy on `expiresAt` removes it later.
 *
 * Imports firebase-admin for TYPES ONLY, so the compiled module has no runtime
 * imports and tests can require functions/lib/accountDeletion.js directly.
 */

export const DELETION_MARKER_TTL_MS = 24 * 60 * 60 * 1000;

export async function writeDeletionMarker(
  db: firestore.Firestore,
  uid: string,
  now: Date,
  serverTimestamp: () => firestore.FieldValue,
): Promise<void> {
  await db.doc(`deletedUsers/${uid}`).set({
    deletedAt: serverTimestamp(),
    expiresAt: new Date(now.getTime() + DELETION_MARKER_TTL_MS),
  });
}

export async function removeDeletionMarker(db: firestore.Firestore, uid: string): Promise<void> {
  await db.doc(`deletedUsers/${uid}`).delete();
}

/** True when err is the Admin SDK's "no such user" error. */
export function isAuthUserNotFound(err: unknown): boolean {
  return (err as { code?: string } | null | undefined)?.code === 'auth/user-not-found';
}

/**
 * Run the auth-user delete, treating "already gone" as success. A repeat or
 * concurrent deleteUserData for a deleted uid must not fail and remove the
 * marker, which would reopen the token-hour window the marker closes.
 */
export async function deleteAuthUserTolerant(deleteUser: () => Promise<unknown>): Promise<void> {
  try {
    await deleteUser();
  } catch (err) {
    if (!isAuthUserNotFound(err)) throw err;
  }
}

export interface DeleteAccountSteps {
  writeMarker(): Promise<void>;
  cancelRevenueCat(): Promise<void>;
  deleteShares(): Promise<void>;
  deleteUserTree(): Promise<void>;
  deleteAuthUser(): Promise<void>;
  removeMarker(): Promise<void>;
  logError(msg: string, err: unknown): void;
}

/**
 * Run the deletion steps in order. On any failure, remove the marker (best
 * effort, so the user can retry or keep using the account) and rethrow the
 * original error.
 */
export async function deleteAccount(steps: DeleteAccountSteps): Promise<void> {
  try {
    await steps.writeMarker();
    await steps.cancelRevenueCat();
    await steps.deleteShares();
    await steps.deleteUserTree();
    await steps.deleteAuthUser();
  } catch (error) {
    try {
      await steps.removeMarker();
    } catch (removeError) {
      steps.logError('deleteAccount: failed to remove deletion marker', removeError);
    }
    throw error;
  }
}
