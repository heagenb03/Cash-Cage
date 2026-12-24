import { PlayerBalance } from '@/types/game';
import { roundToUnit } from '@/utils/roundingUtils';

/**
 * Client ports of the server's two pre-solve steps in
 * `backend/src/solvers/milp_solver.cpp`, so the local fallback starts the greedy
 * from the same balances the MILP would. Keep these in step with the C++.
 * Both return new objects and never mutate their input.
 */

/** Balances within this of zero are treated as zero (server `ROUNDING_THRESHOLD`). */
const THRESHOLD = 0.01;

export interface ParityStep {
  balances: PlayerBalance[];
  warning?: string;
}

/** Cents, halves away from zero (C++ `std::round(x * 100) / 100`). */
function round2(value: number): number {
  const rounded = (Math.sign(value) * Math.round(Math.abs(value) * 100)) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Port of `adjustBalancesForSolver`, minus its tolerance rejection: the client is the
 * only thing that can settle an over-tolerance table, so it always spreads. Each
 * non-zero balance absorbs a share of the imbalance proportional to its size.
 */
export function spreadImbalance(balances: PlayerBalance[]): ParityStep {
  let debts = 0;
  let credits = 0;
  for (const b of balances) {
    if (b.netBalance < -THRESHOLD) debts += -b.netBalance;
    else if (b.netBalance > THRESHOLD) credits += b.netBalance;
  }
  const imbalance = debts - credits;
  if (Math.abs(imbalance) <= THRESHOLD) {
    return { balances: balances.map(b => ({ ...b })) };
  }

  const sum = balances.reduce(
    (s, b) => (Math.abs(b.netBalance) > THRESHOLD ? s + Math.abs(b.netBalance) : s),
    0,
  );
  if (sum <= THRESHOLD) {
    return { balances: balances.map(b => ({ ...b })) };
  }

  return {
    balances: balances.map(b =>
      Math.abs(b.netBalance) > THRESHOLD
        ? // imbalance * (|b| / sum), the C++ order: (imbalance * |b|) / sum can land
          // on the other side of a half-cent and round to a different cent.
          { ...b, netBalance: round2(b.netBalance + imbalance * (Math.abs(b.netBalance) / sum)) }
        : { ...b },
    ),
    warning: `Balances adjusted by $${Math.abs(imbalance).toFixed(2)} to resolve imbalance (distributed proportionally)`,
  };
}

/**
 * Port of `roundBalancesToDollars` plus the server's "was rounded" warning. Rounds
 * every balance to `unit`, then the first player with the strictly largest positive
 * balance absorbs whatever the rounding left over. With nobody positive, the
 * leftover stays (same as the server). `unit <= 0` (Exact) only absorbs the cent residual
 * (`absorbCentResidual`).
 */
export function roundAndAbsorb(balances: PlayerBalance[], unit: number): ParityStep {
  if (!(unit > 0)) {
    return { balances: absorbCentResidual(balances) };
  }

  const rounded = balances.map(b => ({
    ...b,
    netBalance: Math.abs(b.netBalance) > THRESHOLD ? roundToUnit(b.netBalance, unit) : 0,
  }));

  const totalError = rounded.reduce((s, b) => s + b.netBalance, 0);
  if (Math.abs(totalError) > THRESHOLD) {
    let winner = -1;
    let maxWin = 0;
    rounded.forEach((b, i) => {
      if (b.netBalance > maxWin) {
        maxWin = b.netBalance;
        winner = i;
      }
    });
    if (winner >= 0) {
      rounded[winner] = {
        ...rounded[winner],
        netBalance: roundToUnit(rounded[winner].netBalance - totalError, unit),
      };
    }
  }

  const changed = rounded.some(
    (b, i) => Math.abs(b.netBalance - balances[i].netBalance) > THRESHOLD,
  );
  return {
    balances: rounded,
    warning: changed
      ? `Balances rounded to $${unit} increments for easier cash payments`
      : undefined,
  };
}

/**
 * Port of the server's Exact-mode `absorbCentResidual` (finding 1.4). Balances become whole cents,
 * any balance of 1 cent or less becomes 0 (the solver ignores those), and the first player with the
 * strictly largest positive balance absorbs whatever the total is off by. With nobody positive the
 * leftover stays. Integer cents, so float noise around one cent cannot skip it.
 */
export function absorbCentResidual(balances: PlayerBalance[]): PlayerBalance[] {
  const cents = balances.map(b => {
    // Half away from zero, like the server's std::llround (Math.round sends -12.5 to -12).
    const c = Math.sign(b.netBalance) * Math.round(Math.abs(b.netBalance) * 100);
    return Math.abs(c) <= 1 ? 0 : c;
  });
  const residual = cents.reduce((s, c) => s + c, 0);
  if (residual !== 0) {
    let winner = -1;
    let maxWin = 0;
    cents.forEach((c, i) => {
      if (c > maxWin) {
        maxWin = c;
        winner = i;
      }
    });
    if (winner >= 0) cents[winner] -= residual;
  }
  // `|| 0` turns -0 into 0.
  return balances.map((b, i) => ({ ...b, netBalance: cents[i] / 100 || 0 }));
}
