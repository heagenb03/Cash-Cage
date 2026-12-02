import type { SavedPlayer } from '@/services/savedPlayersService';
import { Game, Transaction } from '@/types/game';
import {
  LEADERBOARD_SORT_KEYS,
  LeaderboardRow,
  LeaderboardSortKey,
  sortLeaderboard,
  tableView,
} from '../tableStats';

const row = (
  id: string,
  name: string,
  net: number,
  games: number,
  lastPlayed: Date | null,
  rank: number,
): LeaderboardRow => ({ rank, savedPlayerId: id, name, games, net, lastPlayed });

const d = (day: number): Date => new Date(Date.UTC(2026, 0, day));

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

const game = (id: string, day: number, net: number, currency?: string): Game =>
  ({
    id,
    name: id,
    date: d(day),
    createdAt: d(day),
    status: 'completed',
    currency,
    players: [{ id: `${id}-p`, name: 'A', savedPlayerId: 'sp' }],
    transactions: [
      tx(`${id}-b`, `${id}-p`, 'buyin', 20),
      tx(`${id}-c`, `${id}-p`, 'cashout', 20 + net),
    ],
  }) as unknown as Game;

// Already in net order, as tableView produces it.
const board = (): LeaderboardRow[] => [
  row('a', 'Zed', 50, 2, d(3), 1),
  row('b', 'Amy', 20, 5, d(9), 2),
  row('c', 'bob', 20, 5, d(1), 3),
  row('d', 'Cy', -10, 1, d(9), 4),
];

const ids = (rows: LeaderboardRow[]): string[] => rows.map((r) => r.savedPlayerId);

describe('sortLeaderboard', () => {
  it('net returns the input order (already net order from tableView)', () => {
    const out = sortLeaderboard(board(), 'net');
    expect(ids(out)).toEqual(['a', 'b', 'c', 'd']);
    expect(out.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
  });

  it('games sorts most games first, then net desc, then name', () => {
    const rows = [
      row('a', 'Zed', 50, 2, d(3), 1),
      row('b', 'bob', 20, 5, d(9), 2),
      row('c', 'Amy', 20, 5, d(1), 3),
      row('e', 'Dee', 30, 5, d(1), 4),
      row('d', 'Cy', -10, 1, d(9), 5),
    ];
    expect(ids(sortLeaderboard(rows, 'games'))).toEqual(['e', 'c', 'b', 'a', 'd']);
  });

  it('name sorts A-Z ignoring case, then net desc', () => {
    const rows = [
      row('1', 'bob', 0, 1, d(1), 1),
      row('2', 'Alice', 10, 1, d(1), 2),
      row('3', 'alice', 50, 1, d(1), 3),
    ];
    expect(sortLeaderboard(rows, 'name').map((r) => r.name)).toEqual([
      'alice',
      'Alice',
      'bob',
    ]);
    expect(ids(sortLeaderboard(rows, 'name'))).toEqual(['3', '2', '1']);
  });

  it('name ties (case-insensitive equal, same net and games) keep input order', () => {
    const a = [
      row('1', 'Alice', 10, 3, d(1), 1),
      row('2', 'alice', 10, 3, d(1), 2),
    ];
    expect(ids(sortLeaderboard(a, 'name'))).toEqual(['1', '2']);
    expect(ids(sortLeaderboard([a[1], a[0]], 'name'))).toEqual(['2', '1']);
  });

  it('lastPlayed sorts newest first, then name A-Z', () => {
    expect(ids(sortLeaderboard(board(), 'lastPlayed'))).toEqual(['b', 'd', 'a', 'c']);
  });

  it('rank is unchanged by every key', () => {
    const pairs = (rows: LeaderboardRow[]): string[] =>
      rows.map((r) => `${r.savedPlayerId}:${r.rank}`).sort();
    for (const key of LEADERBOARD_SORT_KEYS as readonly LeaderboardSortKey[]) {
      expect(pairs(sortLeaderboard(board(), key))).toEqual(pairs(board()));
    }
  });

  it('does not mutate its input', () => {
    const input = board();
    const snapshot = [...input];
    sortLeaderboard(input, 'name');
    sortLeaderboard(input, 'lastPlayed');
    expect(input).toEqual(snapshot);
    expect(ids(input)).toEqual(ids(snapshot));
  });
});

describe('tableView leaderboard lastPlayed', () => {
  it("tableView leaderboard rows carry lastPlayed = the player's last counted game date", () => {
    const games = [game('g1', 5, 10), game('g2', 12, -5), game('g3', 20, 30, 'EUR')];
    const sp: SavedPlayer[] = [{ id: 'sp', name: 'A' }];
    const v = tableView(games, sp, 'USD');
    expect(v.leaderboard).toHaveLength(1);
    expect(v.leaderboard[0].lastPlayed).toEqual(d(12));
  });
});
