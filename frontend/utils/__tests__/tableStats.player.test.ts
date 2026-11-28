import { Game, Player, Transaction } from '@/types/game';
import { outcomeOf, playerRows, playerStats } from '../tableStats';

interface MakeGameInput {
  id: string;
  date?: Date | string;
  createdAt?: Date | string;
  status?: 'active' | 'completed';
  currency?: string;
  players?: Player[];
  transactions?: Transaction[];
}

const makeGame = (g: MakeGameInput): Game =>
  ({
    id: g.id,
    name: g.id,
    date: g.date ?? new Date('2026-01-01T00:00:00Z'),
    createdAt: g.createdAt ?? new Date('2026-01-01T00:00:00Z'),
    status: g.status ?? 'completed',
    currency: g.currency,
    players: g.players ?? [],
    transactions: g.transactions ?? [],
  }) as Game;

const tx = (
  id: string,
  playerId: string,
  type: 'buyin' | 'cashout',
  amount: number,
): Transaction => ({
  id,
  playerId,
  type,
  amount,
  timestamp: new Date('2026-01-01T00:00:00Z'),
});

const SP = 'sp_a';

/** One game where SP buys in `buy` and cashes out `buy + net`. */
const netGame = (
  id: string,
  net: number,
  day: number,
  extra: Partial<MakeGameInput> = {},
  buy = 20,
): Game =>
  makeGame({
    id,
    date: new Date(Date.UTC(2026, 0, day)),
    players: [{ id: `${id}-p`, name: 'A', savedPlayerId: SP }],
    transactions: [
      tx(`${id}-b`, `${id}-p`, 'buyin', buy),
      tx(`${id}-c`, `${id}-p`, 'cashout', buy + net),
    ],
    ...extra,
  });

const series = (nets: number[]): Game[] => nets.map((n, i) => netGame(`g${i}`, n, i + 1));

describe('tableStats player', () => {
  it('float noise is even', () => {
    const g = makeGame({
      id: 'a',
      players: [{ id: 'p', name: 'A', savedPlayerId: SP }],
      transactions: [
        tx('1', 'p', 'buyin', 0.1),
        tx('2', 'p', 'buyin', 0.2),
        tx('3', 'p', 'cashout', 0.3),
      ],
    });
    const rows = playerRows([g], SP, 'USD');
    expect(outcomeOf(rows[0].net)).toBe('even');
    expect(playerStats([g], SP, 'USD').winRate).toBe(0);
  });

  it('a saved id bound to two players in one game counts once', () => {
    const g = makeGame({
      id: 'a',
      players: [
        { id: 'p1', name: 'A', savedPlayerId: SP },
        { id: 'p2', name: 'A2', savedPlayerId: SP },
      ],
      transactions: [
        tx('1', 'p1', 'buyin', 10),
        tx('2', 'p1', 'cashout', 20),
        tx('3', 'p2', 'buyin', 10),
        tx('4', 'p2', 'cashout', 6),
      ],
    });
    const stats = playerStats([g], SP, 'USD');
    expect(stats.games).toBe(1);
    expect(stats.rows[0].net).toBe(6);
    expect(stats.rows[0].buyIn).toBe(20);
    expect(stats.rows[0].rebuys).toBe(1);
  });

  it('rebuys', () => {
    const g = makeGame({
      id: 'a',
      players: [{ id: 'p', name: 'A', savedPlayerId: SP }],
      transactions: [
        tx('1', 'p', 'buyin', 5),
        tx('2', 'p', 'buyin', 5),
        tx('3', 'p', 'buyin', 5),
      ],
    });
    expect(playerRows([g], SP, 'USD')[0].rebuys).toBe(2);
    const h = makeGame({
      id: 'b',
      players: [{ id: 'p', name: 'A', savedPlayerId: SP }],
      transactions: [tx('1', 'p', 'cashout', 5)],
    });
    expect(playerRows([h], SP, 'USD')[0].rebuys).toBe(0);
  });

  it('only counted games', () => {
    const games = [
      netGame('a', 5, 1, { currency: 'USD' }),
      netGame('b', 5, 2, { status: 'active' }),
      netGame('c', 5, 3, { currency: 'EUR' }),
    ];
    expect(playerStats(games, SP, 'USD').games).toBe(1);
  });

  it('biggestWin / biggestLoss null when no up / down game', () => {
    const s = playerStats(series([-5, 0]), SP, 'USD');
    expect(s.biggestWin).toBeNull();
    expect(s.biggestLoss?.net).toBe(-5);
    const t = playerStats(series([5, 0]), SP, 'USD');
    expect(t.biggestLoss).toBeNull();
    expect(t.biggestWin?.net).toBe(5);
  });

  it('streaks', () => {
    const s = playerStats(series([5, 5, 0, -5, -5, -5, 5]), SP, 'USD');
    expect(s.longestWinStreak?.length).toBe(2);
    expect(s.longestLossStreak?.length).toBe(3);
    expect(s.currentStreak).toMatchObject({ kind: 'up', length: 1 });
  });

  it('currentStreak null when the last game is even', () => {
    expect(playerStats(series([5, 0]), SP, 'USD').currentStreak).toBeNull();
  });

  it('longest streak tie goes to the earlier run', () => {
    const s = playerStats(series([5, 5, -5, 5, 5]), SP, 'USD');
    expect(s.longestWinStreak?.endIndex).toBe(1);
  });

  it('equal dates order by createdAt then id', () => {
    const d = new Date('2026-02-01T00:00:00Z');
    const late = netGame('a', 1, 1, { date: d, createdAt: new Date('2026-02-01T02:00:00Z') });
    const early = netGame('b', 2, 1, { date: d, createdAt: new Date('2026-02-01T01:00:00Z') });
    const rows = playerRows([late, early], SP, 'USD');
    expect(rows.map((r) => r.gameId)).toEqual(['b', 'a']);
  });

  it('runningNet', () => {
    const s = playerStats(series([10, -5, 20]), SP, 'USD');
    expect(s.runningNet).toEqual([10, 5, 25]);
    expect(s.net).toBe(25);
    expect(s.avgNet).toBe(8.33);
    expect(s.avgBuyIn).toBe(20);
    expect(s.avgRebuys).toBe(0);
    expect(s.winRate).toBeCloseTo(2 / 3);
    expect(s.lastPlayed).toEqual(new Date(Date.UTC(2026, 0, 3)));
  });

  it('unknown id', () => {
    expect(playerStats(series([5]), 'nope', 'USD')).toEqual({
      savedPlayerId: 'nope',
      games: 0,
      net: 0,
      winRate: null,
      biggestWin: null,
      biggestLoss: null,
      avgNet: null,
      avgBuyIn: null,
      avgRebuys: null,
      currentStreak: null,
      longestWinStreak: null,
      longestLossStreak: null,
      rows: [],
      runningNet: [],
      lastPlayed: null,
    });
  });
});
