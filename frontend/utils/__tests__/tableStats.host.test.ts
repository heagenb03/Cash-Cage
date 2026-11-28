import { Game, Player, Transaction } from '@/types/game';
import {
  compareGames,
  countedGames,
  hostStats,
  resolveGameCurrency,
  round2,
  skippedByCurrency,
} from '../tableStats';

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

const buyin = (id: string, playerId: string, amount: number): Transaction => ({
  id,
  playerId,
  type: 'buyin',
  amount,
  timestamp: new Date('2026-01-01T00:00:00Z'),
});

const potGame = (
  id: string,
  pot: number,
  extra: Partial<MakeGameInput> = {},
): Game =>
  makeGame({
    id,
    players: [{ id: 'p1', name: 'A' }],
    transactions: [buyin(`${id}-t`, 'p1', pot)],
    ...extra,
  });

describe('tableStats host', () => {
  it('round2 rounds to 2 dp', () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
  });

  it('resolveGameCurrency falls back to account currency', () => {
    expect(resolveGameCurrency(makeGame({ id: 'a' }), 'GBP')).toBe('GBP');
    expect(resolveGameCurrency(makeGame({ id: 'a', currency: 'EUR' }), 'GBP')).toBe('EUR');
  });

  it('resolveGameCurrency treats an empty-string currency as missing, like withMissingCurrency', () => {
    expect(resolveGameCurrency(makeGame({ id: 'a', currency: '' as any }), 'GBP')).toBe('GBP');
  });

  it('hostStats counts completed games of every currency and ignores active ones', () => {
    const games = [
      potGame('a', 10, { currency: 'USD' }),
      potGame('b', 10, { currency: 'USD' }),
      potGame('c', 10, { currency: 'EUR' }),
      potGame('d', 10, { currency: 'USD', status: 'active' }),
    ];
    expect(hostStats(games, 'USD').games).toBe(3);
  });

  it('trackedByCurrency keeps currencies apart', () => {
    const games = [
      potGame('a', 100, { currency: 'USD' }),
      potGame('b', 50, { currency: 'USD' }),
      potGame('c', 40, { currency: 'EUR' }),
    ];
    expect(hostStats(games, 'USD').trackedByCurrency).toEqual({ USD: 150, EUR: 40 });
  });

  it('unstamped games resolve to the account currency', () => {
    const stats = hostStats([potGame('a', 10)], 'GBP');
    expect(stats.trackedByCurrency).toHaveProperty('GBP', 10);
  });

  it('players counts distinct people', () => {
    const players: Player[] = [
      { id: 'x1', name: 'Alice', savedPlayerId: 'sp_a' },
      { id: 'x2', name: 'Mike ' },
      { id: 'x3', name: 'mike' },
    ];
    const games = [
      makeGame({ id: 'a', players }),
      makeGame({ id: 'b', players }),
    ];
    expect(hostStats(games, 'USD').players).toBe(2);
  });

  it('biggestPot and avgPot use account-currency games only', () => {
    const games = [
      potGame('a', 100, { currency: 'USD' }),
      potGame('b', 300, { currency: 'USD' }),
      potGame('c', 900, { currency: 'EUR' }),
    ];
    const stats = hostStats(games, 'USD');
    expect(stats.biggestPot).toBe(300);
    expect(stats.avgPot).toBe(200);
  });

  it('empty input', () => {
    expect(hostStats([], 'USD')).toEqual({
      games: 0,
      trackedByCurrency: {},
      players: 0,
      biggestPot: null,
      avgPot: null,
    });
  });

  it('compareGames breaks equal dates by createdAt then id', () => {
    const d = new Date('2026-02-01T00:00:00Z');
    const a = makeGame({ id: 'b', date: d, createdAt: new Date('2026-02-01T01:00:00Z') });
    const b = makeGame({ id: 'a', date: d, createdAt: new Date('2026-02-01T02:00:00Z') });
    expect(compareGames(a, b)).toBeLessThan(0);
    const c = makeGame({ id: 'a', date: d, createdAt: d });
    const e = makeGame({ id: 'b', date: d, createdAt: d });
    expect(compareGames(c, e)).toBeLessThan(0);
    expect(compareGames(e, c)).toBeGreaterThan(0);
    const early = makeGame({ id: 'z', date: new Date('2026-01-01T00:00:00Z') });
    expect(compareGames(early, c)).toBeLessThan(0);
  });

  it('compareGames sorts invalid dates as 0 and accepts strings', () => {
    const bad = makeGame({ id: 'a', date: 'nope' });
    const good = makeGame({ id: 'b', date: '2026-01-01T00:00:00Z' });
    expect(compareGames(bad, good)).toBeLessThan(0);
  });

  it('countedGames returns completed account-currency games in order', () => {
    const g1 = potGame('b', 1, { date: new Date('2026-03-01T00:00:00Z') });
    const g2 = potGame('a', 1, { date: new Date('2026-02-01T00:00:00Z'), currency: 'USD' });
    const g3 = potGame('c', 1, { currency: 'EUR' });
    const g4 = potGame('d', 1, { status: 'active' });
    expect(countedGames([g1, g2, g3, g4], 'USD').map((g) => g.id)).toEqual(['a', 'b']);
  });

  it('skippedByCurrency counts other-currency completed games', () => {
    const games = [
      potGame('a', 1, { currency: 'EUR' }),
      potGame('b', 1, { currency: 'EUR' }),
      potGame('c', 1, { currency: 'EUR', status: 'active' }),
      potGame('d', 1, { currency: 'USD' }),
    ];
    expect(skippedByCurrency(games, 'USD')).toEqual({ EUR: 2 });
  });
});
