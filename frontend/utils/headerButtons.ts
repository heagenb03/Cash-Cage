/**
 * Whether the tabs header shows the Help (?) button for a pathname.
 * Home's /game/ screens and the Account tab's /played-game both render a
 * screen that registers a help handler.
 */
export function showsHeaderHelp(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  // The activity pages sit under those paths but register no help handler.
  if (pathname.includes('/game/activity') || pathname.includes('/played-game-activity')) return false;
  return pathname.includes('/game/') || pathname.includes('/played-game');
}
