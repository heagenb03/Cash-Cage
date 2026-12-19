/**
 * Body text for the Settings sign-out confirmation.
 *
 * Sign-out removes this account's games from the device (GameContext runs
 * StorageService.clearAll() on every uid change). Games the server has come back on the
 * next sign-in; a game with a write the server has not acknowledged loses that write.
 * `unconfirmed` is SyncService.loadUnsavedGameCount (stored games + unsent writes).
 */
export function signOutBody(email: string, unconfirmed: number): string {
  const head = `Sign out of ${email}?\n`;
  if (unconfirmed <= 0) {
    return `${head}Your games are saved to your account and will be back when you sign in.`;
  }
  if (unconfirmed === 1) {
    return `${head}1 game hasn't finished syncing. Signing out now will lose its latest changes.`;
  }
  return `${head}${unconfirmed} games haven't finished syncing. Signing out now will lose their latest changes.`;
}
