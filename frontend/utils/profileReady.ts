/**
 * Whether the profile may show its games-derived stats.
 *
 * On a fresh device local storage is empty until the first Firestore merge lands, so
 * zero games with a merge still pending would flash "no games" over a full account.
 * Local data shows at once, and being offline releases the hold (the merge cannot land).
 */
export function profileGamesReady(
  gamesLoading: boolean,
  gameCount: number,
  remoteSettled: boolean,
  isOnline: boolean,
): boolean {
  return !gamesLoading && (gameCount > 0 || remoteSettled || !isOnline);
}
