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

export interface PlayerGameRow {
  gameId: string;
  gameName: string;
  date: Date;
  net: number;
  buyIn: number;
  rebuys: number;
}

export type Outcome = 'up' | 'down' | 'even';

export function outcomeOf(net: number): Outcome {
  const r = round2(net);
  return r > 0 ? 'up' : r < 0 ? 'down' : 'even';
}

export interface Streak {
  kind: 'up' | 'down';
  length: number;
  /** Index into the oldest-first rows. */
  endIndex: number;
}

export interface PlayerStats {
  savedPlayerId: string;
  games: number;
  net: number;
  winRate: number | null;
  biggestWin: PlayerGameRow | null;
  biggestLoss: PlayerGameRow | null;
  avgNet: number | null;
  avgBuyIn: number | null;
  avgRebuys: number | null;
  currentStreak: Streak | null;
  longestWinStreak: Streak | null;
  longestLossStreak: Streak | null;
  rows: PlayerGameRow[];
  runningNet: number[];
  lastPlayed: Date | null;
}

/** One row per counted game the saved player was in, oldest first. */
export function playerRows(
  games: Game[],
  savedPlayerId: string,
  accountCurrency: string,
): PlayerGameRow[] {
  const rows: PlayerGameRow[] = [];
  for (const g of countedGames(games, accountCurrency)) {
    const bound = new Set(
      g.players.filter((p) => p.savedPlayerId === savedPlayerId).map((p) => p.id),
    );
    if (bound.size === 0) continue;
    let net = 0;
    let buyIn = 0;
    for (const b of GameService.calculateBalances(g)) {
      if (!bound.has(b.playerId)) continue;
      net += b.netBalance;
      buyIn += b.totalBuyins;
    }
    const buyins = g.transactions.filter(
      (t) => t.type === 'buyin' && bound.has(t.playerId),
    ).length;
    rows.push({
      gameId: g.id,
      gameName: g.name,
      date: g.date,
      net: round2(net),
      buyIn: round2(buyIn),
      rebuys: Math.max(0, buyins - 1),
    });
  }
  return rows;
}

export function playerStats(
  games: Game[],
  savedPlayerId: string,
  accountCurrency: string,
): PlayerStats {
  const rows = playerRows(games, savedPlayerId, accountCurrency);
  const n = rows.length;

  let total = 0;
  const runningNet: number[] = [];
  let ups = 0;
  let buyIns = 0;
  let rebuys = 0;
  let biggestWin: PlayerGameRow | null = null;
  let biggestLoss: PlayerGameRow | null = null;
  let longestWin: Streak | null = null;
  let longestLoss: Streak | null = null;
  let run: Streak | null = null;

  rows.forEach((row, i) => {
    total = round2(total + row.net);
    runningNet.push(total);
    buyIns += row.buyIn;
    rebuys += row.rebuys;
    const o = outcomeOf(row.net);
    if (o === 'up') {
      ups += 1;
      if (!biggestWin || row.net > biggestWin.net) biggestWin = row;
    } else if (o === 'down') {
      if (!biggestLoss || row.net < biggestLoss.net) biggestLoss = row;
    }
    if (o === 'even') {
      run = null;
      return;
    }
    run = run && run.kind === o ? { ...run, length: run.length + 1, endIndex: i } : { kind: o, length: 1, endIndex: i };
    // Strict > keeps the earlier run on ties.
    if (o === 'up') {
      if (!longestWin || run.length > longestWin.length) longestWin = run;
    } else if (!longestLoss || run.length > longestLoss.length) {
      longestLoss = run;
    }
  });

  const last = n > 0 ? rows[n - 1] : null;
  const currentStreak: Streak | null =
    run && (run as Streak).endIndex === n - 1 ? (run as Streak) : null;

  return {
    savedPlayerId,
    games: n,
    net: total,
    winRate: n ? ups / n : null,
    biggestWin,
    biggestLoss,
    avgNet: n ? round2(total / n) : null,
    avgBuyIn: n ? round2(buyIns / n) : null,
    avgRebuys: n ? round2(rebuys / n) : null,
    currentStreak,
    longestWinStreak: longestWin,
    longestLossStreak: longestLoss,
    rows,
    runningNet,
    lastPlayed: last ? last.date : null,
  };
}
