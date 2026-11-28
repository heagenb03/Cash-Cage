import { GameService } from '@/services/gameService';
import { Game } from '@/types/game';

export const round2 = (x: number): number => Math.round(x * 100) / 100;

export function resolveGameCurrency(game: Game, accountCurrency: string): string {
  return game.currency ?? accountCurrency;
}

function ms(value: Date | string | number | undefined | null): number {
  const t = new Date(value as Date).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** Orders by date ms, then createdAt ms, then id. Invalid dates sort as 0. */
export function compareGames(a: Game, b: Game): number {
  const d = ms(a.date) - ms(b.date);
  if (d !== 0) return d;
  const c = ms(a.createdAt) - ms(b.createdAt);
  if (c !== 0) return c;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Completed games in the account currency, ordered. */
export function countedGames(games: Game[], accountCurrency: string): Game[] {
  return games
    .filter(
      (g) =>
        g.status === 'completed' &&
        resolveGameCurrency(g, accountCurrency) === accountCurrency,
    )
    .sort(compareGames);
}

/** Completed games in other currencies, counted per currency code. */
export function skippedByCurrency(
  games: Game[],
  accountCurrency: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of games) {
    if (g.status !== 'completed') continue;
    const code = resolveGameCurrency(g, accountCurrency);
    if (code === accountCurrency) continue;
    out[code] = (out[code] ?? 0) + 1;
  }
  return out;
}

export interface HostStats {
  games: number;
  trackedByCurrency: Record<string, number>;
  players: number;
  biggestPot: number | null;
  avgPot: number | null;
}

function gamePot(game: Game): number {
  return GameService.calculateBalances(game).reduce(
    (sum, b) => sum + b.totalBuyins,
    0,
  );
}

export function hostStats(games: Game[], accountCurrency: string): HostStats {
  const completed = games.filter((g) => g.status === 'completed');
  const tracked: Record<string, number> = {};
  const people = new Set<string>();
  const accountPots: number[] = [];

  for (const g of completed) {
    const code = resolveGameCurrency(g, accountCurrency);
    const pot = gamePot(g);
    tracked[code] = round2((tracked[code] ?? 0) + pot);
    if (code === accountCurrency) accountPots.push(pot);
    for (const p of g.players) {
      people.add(
        p.savedPlayerId
          ? `s:${p.savedPlayerId}`
          : `n:${p.name.trim().toLowerCase()}`,
      );
    }
  }

  return {
    games: completed.length,
    trackedByCurrency: tracked,
    players: people.size,
    biggestPot: accountPots.length ? round2(Math.max(...accountPots)) : null,
    avgPot: accountPots.length
      ? round2(accountPots.reduce((a, b) => a + b, 0) / accountPots.length)
      : null,
  };
}
