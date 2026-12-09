import { Game, Player, Transaction } from '@/types/game';
import {
  compareGames,
  countedGames,
  formatGamesPerMonth,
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

  it('round2 rounds exact halves away from zero', () => {
    expect(round2(-0.125)).toBe(-0.13);
    expect(round2(0.125)).toBe(0.13);
    expect(round2(-0.001)).toBe(0);
    expect(Object.is(round2(-0.001), 0)).toBe(true);
  });

  it('resolveGameCurrency falls back to account currency', () => {
    expect(resolveGameCurrency(makeGame({ id: 'a' }), 'GBP')).toBe('GBP');
    expect(resolveGameCurrency(makeGame({ id: 'a', currency: 'EUR' }), 'GBP')).toBe('EUR');
  });

  it('resolveGameCurrency treats an empty-string currency as missing, like currencyAfterChange', () => {
    expect(resolveGameCurrency(makeGame({ id: 'a', currency: '' as any }), 'GBP')).toBe('GBP');
  });

  describe('hostStats tiles', () => {
    const now = new Date('2026-12-15T12:00:00');
    const g = (id: string, date: string, seats: number, perSeat: number, extra: Partial<MakeGameInput> = {}) =>
      makeGame({
        id, date: new Date(date),
        players: Array.from({ length: seats }, (_, i) => ({ id: `${id}p${i}`, name: `P${i}` }) as Player),
        transactions: Array.from({ length: seats }, (_, i) => buyin(`${id}t${i}`, `${id}p${i}`, perSeat)),
        ...extra,
      });

    it('averages seats, buy-in per seat, and games per month over account-currency completed games', () => {
      const s = hostStats([g('a', '2026-03-15T12:00:00', 6, 50), g('b', '2026-12-10T12:00:00', 8, 100)], 'USD', now);
      expect(s.avgTable).toBe(7);                       // 14 seats / 2 games
      expect(s.avgBuyIn).toBe(78.57);                   // (300 + 800) / 14, round2
      expect(s.gamesPerMonth).toBe(0.2);                // 2 games / 10 months (Mar..Dec inclusive)
    });
    it('rounds avgTable and gamesPerMonth to one decimal', () => {
      const s = hostStats([g('a', '2026-12-01T12:00:00', 7, 10), g('b', '2026-12-02T12:00:00', 7, 10), g('c', '2026-12-03T12:00:00', 8, 10)], 'USD', now);
      expect(s.avgTable).toBe(7.3);
      expect(s.gamesPerMonth).toBe(3);
    });
    it('ignores active games and games in another currency', () => {
      const s = hostStats([
        g('a', '2026-12-01T12:00:00', 4, 20),
        g('b', '2026-12-01T12:00:00', 10, 500, { currency: 'EUR' }),
        g('c', '2026-12-01T12:00:00', 10, 500, { status: 'active' }),
      ], 'USD', now);
      expect(s).toEqual({ avgTable: 4, avgBuyIn: 20, gamesPerMonth: 1 });
    });
    it('returns all nulls with no account-currency games', () => {
      expect(hostStats([], 'USD', now)).toEqual({ avgTable: null, avgBuyIn: null, gamesPerMonth: null });
    });
    it('clamps the month span to 1 when the first game is dated after now', () => {
      expect(hostStats([g('a', '2027-02-10T12:00:00', 4, 20)], 'USD', now).gamesPerMonth).toBe(1);
    });
    it('one game 24 months back rounds to 0', () => {
      expect(hostStats([g('a', '2025-01-10T12:00:00', 4, 20)], 'USD', now).gamesPerMonth).toBe(0);
    });
    it('one game 20 months back is 0.05, which rounds up to 0.1', () => {
      expect(hostStats([g('a', '2025-05-10T12:00:00', 4, 20)], 'USD', now).gamesPerMonth).toBe(0.1);
    });
    it('gives null buy-in and table averages when the counted games have no seats', () => {
      const s = hostStats([makeGame({ id: 'z', date: new Date('2026-12-01T12:00:00') })], 'USD', now);
      expect(s.avgBuyIn).toBeNull();
      expect(s.avgTable).toBeNull();
      expect(s.gamesPerMonth).toBe(1);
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

describe('formatGamesPerMonth', () => {
  it('reads <0.1 for a rate that rounded to 0', () => {
    expect(formatGamesPerMonth(0)).toBe('<0.1');
  });
  it('keeps one decimal otherwise', () => {
    expect(formatGamesPerMonth(0.1)).toBe('0.1');
    expect(formatGamesPerMonth(1.3)).toBe('1.3');
    expect(formatGamesPerMonth(3)).toBe('3.0');
  });
});
