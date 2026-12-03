import { LEFTOVER_AGE_MS, idsStillLeftover, lastActivity, leftoverLabel, oldLeftoverGames } from '@/utils/leftoverGames';
import type { Game, Transaction } from '@/types/game';

const NOW = new Date('2026-12-03T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const ago = (h: number) => new Date(NOW.getTime() - h * HOUR);

function tx(type: 'buyin' | 'cashout', hoursAgo: number, playerId = 'p1'): Transaction {
  return { id: `${type}-${playerId}-${hoursAgo}`, playerId, type, amount: 20, timestamp: ago(hoursAgo) };
}

function game(id: string, createdHoursAgo: number, over: Partial<Game> = {}): Game {
  return {
    id,
    name: id,
    date: ago(createdHoursAgo),
    status: 'active',
    players: [],
    transactions: [],
    createdAt: ago(createdHoursAgo),
    ...over,
  } as Game;
}

describe('oldLeftoverGames', () => {
  it('is 24 hours', () => {
    expect(LEFTOVER_AGE_MS).toBe(24 * HOUR);
  });

  it('counts an active game with no transactions created 25 h ago', () => {
    expect(oldLeftoverGames([game('a', 25)], NOW).map((g) => g.id)).toEqual(['a']);
  });

  it('skips a game created 23 h ago', () => {
    expect(oldLeftoverGames([game('a', 23)], NOW)).toEqual([]);
  });

  it('skips a game with any cash-out, even 3 days old', () => {
    const g = game('a', 72, { transactions: [tx('buyin', 72), tx('cashout', 71)] });
    expect(oldLeftoverGames([g], NOW)).toEqual([]);
  });

  it('skips a game whose cash-out player is no longer in players', () => {
    const g = game('a', 72, {
      players: [{ id: 'p2', name: 'Kept' }],
      transactions: [tx('cashout', 71, 'gone')],
    });
    expect(oldLeftoverGames([g], NOW)).toEqual([]);
  });

  it('uses the newest transaction time: a 2 h old buy-in on a 3-day-old game is not old', () => {
    const g = game('a', 72, { transactions: [tx('buyin', 72), tx('buyin', 2, 'p2')] });
    expect(oldLeftoverGames([g], NOW)).toEqual([]);
  });

  it('counts a game whose newest transaction is older than 24 h', () => {
    const g = game('a', 72, { transactions: [tx('buyin', 70)] });
    expect(oldLeftoverGames([g], NOW)).toHaveLength(1);
  });

  it('skips completed games', () => {
    expect(oldLeftoverGames([game('a', 72, { status: 'completed' })], NOW)).toEqual([]);
  });

  it('orders newest-created first', () => {
    const list = oldLeftoverGames([game('old', 100), game('newer', 30), game('mid', 50)], NOW);
    expect(list.map((g) => g.id)).toEqual(['newer', 'mid', 'old']);
  });
});

describe('lastActivity', () => {
  it('is createdAt with no transactions, else the newest transaction', () => {
    expect(lastActivity(game('a', 72))).toEqual(ago(72));
    expect(lastActivity(game('a', 72, { transactions: [tx('buyin', 60), tx('buyin', 10, 'p2')] }))).toEqual(ago(10));
  });
});

describe('leftoverLabel', () => {
  it('pluralises', () => {
    expect(leftoverLabel(1)).toBe('Clear 1 old game');
    expect(leftoverLabel(2)).toBe('Clear 2 old games');
  });
});

describe('idsStillLeftover', () => {
  it('keeps only captured ids that are still leftovers now', () => {
    const games = [game('a', 72), game('b', 72), game('c', 72)];
    expect(idsStillLeftover(['a', 'b', 'c'], games, NOW)).toEqual(['a', 'b', 'c']);
  });

  it('drops a game that gained a cash-out since capture', () => {
    const games = [game('a', 72), game('b', 72, { transactions: [tx('cashout', 1)] })];
    expect(idsStillLeftover(['a', 'b'], games, NOW)).toEqual(['a']);
  });

  it('drops a game touched recently, completed, or already gone', () => {
    const games = [game('a', 72, { transactions: [tx('buyin', 2)] }), game('b', 72, { status: 'completed' })];
    expect(idsStillLeftover(['a', 'b', 'gone'], games, NOW)).toEqual([]);
  });

  it('never adds a leftover that was not captured', () => {
    expect(idsStillLeftover(['a'], [game('a', 72), game('b', 72)], NOW)).toEqual(['a']);
  });

  it('returns nothing for nothing captured', () => {
    expect(idsStillLeftover([], [game('a', 72)], NOW)).toEqual([]);
  });
});
