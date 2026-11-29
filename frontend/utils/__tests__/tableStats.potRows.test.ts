import { Game, Player, Transaction } from '@/types/game';
import { potRows } from '../tableStats';

const players = (n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}` }) as Player);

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

const makeGame = (
  id: string,
  date: string,
  opts: Partial<Pick<Game, 'status' | 'currency' | 'players' | 'transactions'>> = {},
): Game =>
  ({
    id,
    name: `Game ${id}`,
    date: new Date(date),
    createdAt: new Date(date),
    status: opts.status ?? 'completed',
    currency: opts.currency ?? 'USD',
    players: opts.players ?? players(2),
    transactions: opts.transactions ?? [],
  }) as Game;

describe('potRows', () => {
  it('orders oldest first and skips active and other-currency games', () => {
    const games = [
      makeGame('c', '2026-03-01T00:00:00Z'),
      makeGame('a', '2026-01-01T00:00:00Z'),
      makeGame('act', '2026-02-15T00:00:00Z', { status: 'active' }),
      makeGame('eur', '2026-02-10T00:00:00Z', { currency: 'EUR' }),
      makeGame('b', '2026-02-01T00:00:00Z'),
    ];
    const rows = potRows(games, 'USD');
    expect(rows.map((r) => r.gameId)).toEqual(['a', 'b', 'c']);
    expect(rows[0].name).toBe('Game a');
    expect(rows[0].date).toEqual(new Date('2026-01-01T00:00:00Z'));
  });

  it('pot is the sum of buy-ins, rounded to 2dp', () => {
    const g = makeGame('a', '2026-01-01T00:00:00Z', {
      transactions: [
        tx('t1', 'p1', 'buyin', 10.1),
        tx('t2', 'p2', 'buyin', 20.2),
        tx('t3', 'p1', 'cashout', 5),
        tx('t4', 'p2', 'cashout', 25.3),
      ],
    });
    expect(potRows([g], 'USD')[0].pot).toBe(30.3);
  });

  it('players counts every player in the game', () => {
    const g = makeGame('a', '2026-01-01T00:00:00Z', { players: players(2) });
    expect(potRows([g], 'USD')[0].players).toBe(2);
  });

  it('an unstamped game counts as the account currency', () => {
    const g = { ...makeGame('a', '2026-01-01T00:00:00Z'), currency: undefined } as Game;
    expect(potRows([g], 'USD')).toHaveLength(1);
  });

  it('empty input gives []', () => {
    expect(potRows([], 'USD')).toEqual([]);
  });
});
