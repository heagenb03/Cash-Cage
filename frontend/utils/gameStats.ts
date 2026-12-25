import type { Game } from '@/types/game';
import { calculateBuyinTotal } from '@/utils/gamePot';
import { roundCents } from '@/utils/roundCents';

export type MoneyState =
  | { kind: 'toCashOut'; amount: number } // amount >= 0
  | { kind: 'balanced' }
  | { kind: 'short'; amount: number } // buy-ins > cash-outs beyond tolerance, all done
  // cash-outs > buy-ins: any amount > 0 mid-game, beyond tolerance when all done.
  // withinTolerance is true only mid-game, for an overage <= tolerance (shown without
  // the warning colour; the tolerance is the solver's absorb limit, not "doesn't matter").
  | { kind: 'over'; amount: number; withinTolerance: boolean };

export interface GameStats {
  pot: number; // total buy-ins
  playerCount: number;
  stillIn: number; // players without completedAt
  isCompleted: boolean; // game.status === 'completed'
  allDone: boolean; // isCompleted || (playerCount > 0 && stillIn === 0)
  money: MoneyState;
}

/**
 * Header stats for the active screen. Recomputed on every call (no memo): the
 * transactions array is mutated in place, see `gamePot.ts`.
 *
 * Totals sum every buy-in / cash-out transaction, the same figures
 * `SettlementService.validateSettlements` totals. The difference is rounded to
 * cents so float noise (0.1 + 0.2) cannot flip the tolerance test.
 */
export function computeGameStats(
  game: Pick<Game, 'status' | 'players' | 'transactions'>,
  tolerance: number,
): GameStats {
  const pot = calculateBuyinTotal(game.transactions);
  const cashOuts = game.transactions.reduce(
    (sum, t) => (t.type === 'cashout' ? sum + t.amount : sum),
    0,
  );
  const playerCount = game.players.length;
  const stillIn = game.players.filter((p) => !p.completedAt).length;
  const isCompleted = game.status === 'completed';
  const allDone = isCompleted || (playerCount > 0 && stillIn === 0);
  const diff = roundCents(pot - cashOuts); // > 0: money still owed out

  let money: MoneyState;
  if (!allDone) {
    money =
      diff >= 0
        ? { kind: 'toCashOut', amount: diff }
        : { kind: 'over', amount: -diff, withinTolerance: -diff <= tolerance };
  } else if (Math.abs(diff) <= tolerance) {
    money = { kind: 'balanced' };
  } else if (diff > 0) {
    money = { kind: 'short', amount: diff };
  } else {
    money = { kind: 'over', amount: -diff, withinTolerance: false };
  }

  return { pot, playerCount, stillIn, isCompleted, allDone, money };
}
