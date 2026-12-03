import type { Game } from '@/types/game';

export const LEFTOVER_AGE_MS = 24 * 60 * 60 * 1000;

/** Newest transaction time, else when the game was created. */
export function lastActivity(game: Game): Date {
  let newest = game.createdAt;
  for (const t of game.transactions) {
    if (t.timestamp.getTime() > newest.getTime()) newest = t.timestamp;
  }
  return newest;
}

/**
 * Active games with no cash-out that nothing has touched for over 24 h: what a
 * first-timer leaves behind while trying the app. Any cash-out (even one whose
 * player was removed) means real use, so the game is never listed.
 */
export function oldLeftoverGames(games: readonly Game[], now: Date): Game[] {
  return games
    .filter(
      (g) =>
        g.status === 'active' &&
        !g.transactions.some((t) => t.type === 'cashout') &&
        now.getTime() - lastActivity(g).getTime() > LEFTOVER_AGE_MS,
    )
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export function leftoverLabel(count: number): string {
  return count === 1 ? 'Clear 1 old game' : `Clear ${count} old games`;
}
