import { computeGameStats } from '@/utils/gameStats';
import type { Game, Player, Transaction } from '@/types/game';

type Tx = [string, 'buyin' | 'cashout', number];

function player(id: string, done = false): Player {
  return done ? { id, name: id, completedAt: new Date(0) } : { id, name: id };
}

function game(
  players: Player[],
  txs: Tx[],
  status: Game['status'] = 'active',
): Pick<Game, 'status' | 'players' | 'transactions'> {
  const transactions: Transaction[] = txs.map(([playerId, type, amount], i) => ({
    id: `t${i}`,
    playerId,
    type,
    amount,
    timestamp: new Date(i),
  }));
  return { status, players, transactions };
}

describe('computeGameStats', () => {
  it('no players → toCashOut 0, allDone false', () => {
    const s = computeGameStats(game([], []), 2.5);
    expect(s.money).toEqual({ kind: 'toCashOut', amount: 0 });
    expect(s.allDone).toBe(false);
  });

  it('mid-game: pot 80, no cash-outs, 2 of 2 in', () => {
    const s = computeGameStats(
      game([player('a'), player('b')], [['a', 'buyin', 40], ['b', 'buyin', 40]]),
      2.5,
    );
    expect(s).toMatchObject({
      pot: 80,
      stillIn: 2,
      playerCount: 2,
      money: { kind: 'toCashOut', amount: 80 },
    });
  });

  it('mid-game, cash-outs equal buy-ins with players in → toCashOut 0', () => {
    const players = [player('a'), player('b'), ...['c', 'd', 'e', 'f'].map((i) => player(i, true))];
    const s = computeGameStats(
      game(players, [['a', 'buyin', 2100], ['c', 'cashout', 2100]]),
      2.5,
    );
    expect(s.stillIn).toBe(2);
    expect(s.money).toEqual({ kind: 'toCashOut', amount: 0 });
  });

  it('mid-game, cash-outs exceed buy-ins → over 380', () => {
    const s = computeGameStats(
      game([player('a'), player('b'), player('c', true)], [['a', 'buyin', 2100], ['c', 'cashout', 2480]]),
      2.5,
    );
    expect(s.money).toEqual({ kind: 'over', amount: 380, withinTolerance: false });
  });

  it('mid-game over within tolerance → withinTolerance true', () => {
    const s = computeGameStats(
      game([player('a'), player('b', true)], [['a', 'buyin', 100], ['b', 'cashout', 101]]),
      2.5,
    );
    expect(s.money).toEqual({ kind: 'over', amount: 1, withinTolerance: true });
  });

  it('mid-game over exactly at tolerance → withinTolerance true', () => {
    const s = computeGameStats(
      game([player('a'), player('b', true)], [['a', 'buyin', 100], ['b', 'cashout', 102.5]]),
      2.5,
    );
    expect(s.money).toEqual({ kind: 'over', amount: 2.5, withinTolerance: true });
  });

  it('mid-game over beyond tolerance → withinTolerance false', () => {
    const s = computeGameStats(
      game([player('a'), player('b', true)], [['a', 'buyin', 100], ['b', 'cashout', 105]]),
      2.5,
    );
    expect(s.money).toEqual({ kind: 'over', amount: 5, withinTolerance: false });
  });

  it('Exact tolerance: one-cent mid-game over → withinTolerance false', () => {
    const s = computeGameStats(
      game([player('a'), player('b', true)], [['a', 'buyin', 100], ['b', 'cashout', 100.01]]),
      0,
    );
    expect(s.money).toEqual({ kind: 'over', amount: 0.01, withinTolerance: false });
  });

  it('all done, |diff| 2 <= tolerance 2.5 → balanced', () => {
    const s = computeGameStats(
      game([player('a', true)], [['a', 'buyin', 100], ['a', 'cashout', 98]]),
      2.5,
    );
    expect(s.allDone).toBe(true);
    expect(s.money).toEqual({ kind: 'balanced' });
  });

  it('all done, buy-ins 100 more → short 100', () => {
    const s = computeGameStats(
      game([player('a', true)], [['a', 'buyin', 200], ['a', 'cashout', 100]]),
      2.5,
    );
    expect(s.money).toEqual({ kind: 'short', amount: 100 });
  });

  it('all done, cash-outs 15 more → over 15', () => {
    const s = computeGameStats(
      game([player('a', true)], [['a', 'buyin', 100], ['a', 'cashout', 115]]),
      2.5,
    );
    expect(s.money).toEqual({ kind: 'over', amount: 15, withinTolerance: false });
  });

  it('status completed with players lacking completedAt → allDone, isCompleted', () => {
    const s = computeGameStats(
      game([player('a')], [['a', 'buyin', 100], ['a', 'cashout', 50]], 'completed'),
      2.5,
    );
    expect(s.allDone).toBe(true);
    expect(s.isCompleted).toBe(true);
    expect(s.money).toEqual({ kind: 'short', amount: 50 });
  });

  it('stillIn counts only players without completedAt', () => {
    const s = computeGameStats(game([player('a', true), player('b'), player('c')], []), 2.5);
    expect(s.stillIn).toBe(2);
    expect(s.playerCount).toBe(3);
  });

  it('float noise does not leak (0.1 + 0.2 buy-ins vs 0.3 cash-out is balanced at tolerance 0)', () => {
    const s = computeGameStats(
      game([player('a', true)], [['a', 'buyin', 0.1], ['a', 'buyin', 0.2], ['a', 'cashout', 0.3]]),
      0,
    );
    expect(s.money).toEqual({ kind: 'balanced' });
  });

  it('float-noise zero difference mid-game → toCashOut 0, never -0', () => {
    const s = computeGameStats(
      game(
        [player('a', true), player('b', true), player('c', true), player('d')],
        [
          ['a', 'buyin', 20], ['b', 'buyin', 20], ['c', 'buyin', 20],
          ['a', 'cashout', 20.53], ['b', 'cashout', 25.09], ['c', 'cashout', 14.38],
        ],
      ),
      2.5,
    );
    expect(s.money).toEqual({ kind: 'toCashOut', amount: 0 });
    expect(Object.is((s.money as { amount: number }).amount, -0)).toBe(false);
  });
});
