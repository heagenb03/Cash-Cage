import { GameService } from '@/services/gameService';
import type { SavedPlayer } from '@/services/savedPlayersService';
import { Game, PlayerBalance } from '@/types/game';

/** Rounds to 2 dp. `|| 0` keeps float noise from returning -0 (renders "-$0"). */
export const round2 = (x: number): number => Math.sign(x) * Math.round(Math.abs(x) * 100) / 100 || 0;

/**
 * A game's currency, or the account's when it has none. `||`, not `??`: an empty
 * string counts as missing, exactly as GameService.currencyAfterChange treats it.
 */
export function resolveGameCurrency(game: Game, accountCurrency: string): string {
  return game.currency || accountCurrency;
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
  avgTable: number | null;
  avgBuyIn: number | null;
  gamesPerMonth: number | null;
}

export function gamePot(game: Game): number {
  return GameService.calculateBalances(game).reduce(
    (sum, b) => sum + b.totalBuyins,
    0,
  );
}

export interface PotRow {
  gameId: string;
  date: Date;
  name: string;
  players: number;
  pot: number;
}

/** One row per counted game, oldest first: the table pot (sum of buy-ins) and head count. */
export function potRows(games: Game[], accountCurrency: string): PotRow[] {
  return countedGames(games, accountCurrency).map((g) => ({
    gameId: g.id,
    date: new Date(g.date),
    name: g.name,
    players: g.players.length,
    pot: round2(gamePot(g)),
  }));
}

const round1 = (x: number): number => Math.round(x * 10) / 10;

/**
 * Account-tile numbers over the account-currency completed games: average seats per
 * game, average buy-in per seat, and games per calendar month (inclusive of the first
 * game's month, at least 1).
 */
export function hostStats(
  games: Game[],
  accountCurrency: string,
  now: Date = new Date(),
): HostStats {
  const counted = countedGames(games, accountCurrency);
  if (counted.length === 0) {
    return { avgTable: null, avgBuyIn: null, gamesPerMonth: null };
  }

  let seats = 0;
  let buyins = 0;
  for (const g of counted) {
    seats += g.players.length;
    buyins += gamePot(g);
  }

  // countedGames is sorted oldest first, so counted[0] is the earliest game.
  const first = new Date(counted[0].date);
  const months = Math.max(
    1,
    now.getFullYear() * 12 + now.getMonth() -
      (first.getFullYear() * 12 + first.getMonth()) +
      1,
  );

  return {
    avgTable: seats ? round1(seats / counted.length) : null,
    avgBuyIn: seats ? round2(buyins / seats) : null,
    gamesPerMonth: round1(counted.length / months),
  };
}

/**
 * GAMES / MONTH tile text. hostStats rounds to one decimal and is null with no games, so 0 means
 * at least one game but under 0.05 a month: show "<0.1" rather than a misleading "0.0".
 */
export function formatGamesPerMonth(n: number): string {
  return n === 0 ? '<0.1' : n.toFixed(1);
}

export interface PlayerGameRow {
  gameId: string;
  gameName: string;
  date: Date;
  net: number;
  buyIn: number;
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
  currentStreak: Streak | null;
  longestWinStreak: Streak | null;
  longestLossStreak: Streak | null;
  rows: PlayerGameRow[];
  lastPlayed: Date | null;
}

/** Each game's balances, computed on first use and kept for the rest of the call. */
type BalancesOf = (game: Game) => PlayerBalance[];

function memoBalances(): BalancesOf {
  const cache = new Map<string, PlayerBalance[]>();
  return (game) => {
    let b = cache.get(game.id);
    if (!b) {
      b = GameService.calculateBalances(game);
      cache.set(game.id, b);
    }
    return b;
  };
}

/** Rows for one saved player over already-counted games. */
function rowsFor(counted: Game[], balancesOf: BalancesOf, savedPlayerId: string): PlayerGameRow[] {
  const rows: PlayerGameRow[] = [];
  for (const g of counted) {
    const bound = new Set(
      g.players.filter((p) => p.savedPlayerId === savedPlayerId).map((p) => p.id),
    );
    if (bound.size === 0) continue;
    let net = 0;
    let buyIn = 0;
    for (const b of balancesOf(g)) {
      if (!bound.has(b.playerId)) continue;
      net += b.netBalance;
      buyIn += b.totalBuyins;
    }
    rows.push({
      gameId: g.id,
      gameName: g.name,
      date: g.date,
      net: round2(net),
      buyIn: round2(buyIn),
    });
  }
  return rows;
}

/** One row per counted game the saved player was in, oldest first. */
export function playerRows(
  games: Game[],
  savedPlayerId: string,
  accountCurrency: string,
): PlayerGameRow[] {
  return rowsFor(countedGames(games, accountCurrency), memoBalances(), savedPlayerId);
}

export function playerStats(
  games: Game[],
  savedPlayerId: string,
  accountCurrency: string,
): PlayerStats {
  return statsFromRows(savedPlayerId, playerRows(games, savedPlayerId, accountCurrency));
}

function statsFromRows(savedPlayerId: string, rows: PlayerGameRow[]): PlayerStats {
  const n = rows.length;

  let total = 0;
  let ups = 0;
  let buyIns = 0;
  let biggestWin: PlayerGameRow | null = null;
  let biggestLoss: PlayerGameRow | null = null;
  let longestWin: Streak | null = null;
  let longestLoss: Streak | null = null;
  let run: Streak | null = null;

  rows.forEach((row, i) => {
    total = round2(total + row.net);
    buyIns += row.buyIn;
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
    currentStreak,
    longestWinStreak: longestWin,
    longestLossStreak: longestLoss,
    rows,
    lastPlayed: last ? last.date : null,
  };
}

export type RecordId =
  | 'biggestNight'
  | 'worstNight'
  | 'upMost'
  | 'downMost'
  | 'mostGames'
  | 'hotStreak'
  | 'coldStreak'
  | 'biggestBuyIn'
  | 'sharpest';

export const RECORD_ORDER: readonly RecordId[] = [
  'biggestNight',
  'worstNight',
  'upMost',
  'downMost',
  'mostGames',
  'hotStreak',
  'coldStreak',
  'biggestBuyIn',
  'sharpest',
];

export interface TableRecord {
  id: RecordId;
  savedPlayerId: string;
  name: string;
  /** Money for nights/totals/buy-in, a count for games/streaks, 0-1 for sharpest. */
  value: number;
  date?: Date;
  /** Streaks only: the first game of the run (`date` is the last). */
  startDate?: Date;
  /** Biggest/worst night only: the game it happened in. */
  gameName?: string;
  active?: boolean;
  /** Player records only (upMost, downMost, mostGames, sharpest): counted games. */
  games?: number;
  /** Player records only: counted games with net > 0 (0-net nights are not wins). */
  wins?: number;
  /** Player records only: the player's first counted game. */
  firstDate?: Date;
}

export interface LeaderboardRow {
  rank: number;
  savedPlayerId: string;
  name: string;
  games: number;
  net: number;
  /** The player's last counted game date; non-null for any row on the board. */
  lastPlayed: Date | null;
}

export type LeaderboardSortKey = 'net' | 'games' | 'name' | 'lastPlayed';

export const LEADERBOARD_SORT_KEYS: readonly LeaderboardSortKey[] = [
  'net',
  'games',
  'name',
  'lastPlayed',
];

/**
 * Net order: net desc, then games desc, then an ordinal name compare (not
 * localeCompare). The one comparator behind tableView's ranking and sortLeaderboard('net').
 */
const byNetOrder = (
  a: Pick<LeaderboardRow, 'net' | 'games' | 'name'>,
  b: Pick<LeaderboardRow, 'net' | 'games' | 'name'>,
): number =>
  b.net - a.net ||
  b.games - a.games ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const byName = (a: LeaderboardRow, b: LeaderboardRow): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/**
 * Re-orders leaderboard rows for display. Returns a new array; never mutates
 * the input and never changes `rank` (rank is always the net-order position).
 *
 * Ties that survive a key's comparator (e.g. `Alice` and `alice` with equal net
 * and games under `name`, or fully identical rows) keep their INPUT order, which
 * is net order from `tableView`; this relies on Array.prototype.sort being stable.
 * The `net` key deliberately reuses tableView's ordinal `<` / `>` name compare
 * (not localeCompare) so its order matches tableView's exactly.
 */
export function sortLeaderboard(
  rows: LeaderboardRow[],
  key: LeaderboardSortKey,
): LeaderboardRow[] {
  const time = (r: LeaderboardRow): number => (r.lastPlayed ? r.lastPlayed.getTime() : 0);
  const sorted = [...rows];
  switch (key) {
    case 'net':
      return sorted.sort(byNetOrder);
    case 'games':
      return sorted.sort((a, b) => b.games - a.games || b.net - a.net || byName(a, b));
    case 'name':
      return sorted.sort((a, b) => byName(a, b) || b.net - a.net);
    case 'lastPlayed':
      return sorted.sort((a, b) => time(b) - time(a) || byName(a, b));
  }
}

export interface TableView {
  records: TableRecord[];
  leaderboard: LeaderboardRow[];
  statsById: Record<string, PlayerStats>;
}

interface Candidate {
  record: TableRecord;
  /** The game that breaks ties: earlier wins. */
  tieGame: Game;
}

/** Highest value (dir 1) or lowest (dir -1); ties go to the earlier tieGame. */
function pickBest(cands: Candidate[], dir: 1 | -1): TableRecord | null {
  let best: Candidate | null = null;
  for (const c of cands) {
    if (
      !best ||
      c.record.value * dir > best.record.value * dir ||
      (c.record.value === best.record.value &&
        compareGames(c.tieGame, best.tieGame) < 0)
    ) {
      best = c;
    }
  }
  return best ? best.record : null;
}

export function tableView(
  games: Game[],
  savedPlayers: SavedPlayer[],
  accountCurrency: string,
): TableView {
  const counted = countedGames(games, accountCurrency);
  const gameById = new Map<string, Game>();
  for (const g of counted) gameById.set(g.id, g);
  // Balances once per game, not once per saved player.
  const balancesOf = memoBalances();

  const statsById: Record<string, PlayerStats> = {};
  const people: { sp: SavedPlayer; stats: PlayerStats }[] = [];
  for (const sp of savedPlayers) {
    const stats = statsFromRows(sp.id, rowsFor(counted, balancesOf, sp.id));
    if (stats.games < 1) continue;
    statsById[sp.id] = stats;
    people.push({ sp, stats });
  }

  const gameOf = (row: PlayerGameRow): Game => gameById.get(row.gameId) as Game;
  const lastGame = (stats: PlayerStats): Game => gameOf(stats.rows[stats.rows.length - 1]);

  const rowCands = (
    pick: (row: PlayerGameRow) => number | null,
    withGameName = false,
  ): Candidate[] => {
    const out: Candidate[] = [];
    for (const { sp, stats } of people) {
      for (const row of stats.rows) {
        const value = pick(row);
        if (value === null) continue;
        out.push({
          record: {
            id: 'biggestNight',
            savedPlayerId: sp.id,
            name: sp.name,
            value,
            date: row.date,
            ...(withGameName ? { gameName: row.gameName } : {}),
          },
          tieGame: gameOf(row),
        });
      }
    }
    return out;
  };

  const playerCands = (pick: (stats: PlayerStats) => number | null): Candidate[] => {
    const out: Candidate[] = [];
    for (const { sp, stats } of people) {
      const value = pick(stats);
      if (value === null) continue;
      out.push({
        record: {
          id: 'mostGames',
          savedPlayerId: sp.id,
          name: sp.name,
          value,
          games: stats.games,
          wins: stats.rows.filter((r) => r.net > 0).length,
          firstDate: stats.rows[0].date,
        },
        tieGame: lastGame(stats),
      });
    }
    return out;
  };

  const streakCands = (kind: 'up' | 'down'): Candidate[] => {
    const out: Candidate[] = [];
    for (const { sp, stats } of people) {
      const streak = kind === 'up' ? stats.longestWinStreak : stats.longestLossStreak;
      if (!streak || streak.length < 2) continue;
      const cur = stats.currentStreak;
      out.push({
        record: {
          id: 'hotStreak',
          savedPlayerId: sp.id,
          name: sp.name,
          value: streak.length,
          startDate: stats.rows[streak.endIndex - streak.length + 1].date,
          date: stats.rows[streak.endIndex].date,
          active: !!cur && cur.kind === kind && cur.endIndex === streak.endIndex,
        },
        tieGame: gameOf(stats.rows[streak.endIndex]),
      });
    }
    return out;
  };

  const records: TableRecord[] = [];
  const add = (id: RecordId, rec: TableRecord | null): void => {
    if (rec) records.push({ ...rec, id });
  };

  add('biggestNight', pickBest(rowCands((r) => (r.net > 0 ? r.net : null), true), 1));
  add('worstNight', pickBest(rowCands((r) => (r.net < 0 ? r.net : null), true), -1));
  add('upMost', pickBest(playerCands((s) => (s.net > 0 ? s.net : null)), 1));
  add('downMost', pickBest(playerCands((s) => (s.net < 0 ? s.net : null)), -1));
  add('mostGames', pickBest(playerCands((s) => s.games), 1));
  add('hotStreak', pickBest(streakCands('up'), 1));
  add('coldStreak', pickBest(streakCands('down'), 1));
  add('biggestBuyIn', pickBest(rowCands((r) => (r.buyIn > 0 ? r.buyIn : null)), 1));
  add('sharpest', pickBest(playerCands((s) => (s.games >= 5 && s.winRate != null && s.winRate > 0 ? s.winRate : null)), 1));

  const leaderboard = people
    .map(({ sp, stats }) => ({
      savedPlayerId: sp.id,
      name: sp.name,
      games: stats.games,
      net: stats.net,
      lastPlayed: stats.lastPlayed,
    }))
    .sort(byNetOrder)
    .map((row, i) => ({ rank: i + 1, ...row }));

  return { records, leaderboard, statsById };
}
