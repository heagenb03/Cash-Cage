import { PlayerBalance } from '@/types/game';
import { spreadImbalance, roundAndAbsorb, absorbCentResidual } from '@/utils/settlementParity';

const bal = (playerName: string, netBalance: number): PlayerBalance => ({
  playerId: playerName,
  playerName,
  totalBuyins: netBalance < 0 ? -netBalance : 0,
  totalCashouts: netBalance > 0 ? netBalance : 0,
  netBalance,
});

const nets = (bs: PlayerBalance[]) => bs.map(b => b.netBalance);

// bug-357: winners total 1000, losers total 940 → $60 short.
const phil = () => [
  bal('Doyle', 400), bal('Maria', 380), bal('Phil', 220),
  bal('Daniel', -400), bal('Johnny', -300), bal('Wolfgang', -240),
];

describe('spreadImbalance (port of adjustBalancesForSolver)', () => {
  it('spreads the bug-357 table', () => {
    const { balances, warning } = spreadImbalance(phil());
    expect(nets(balances)).toEqual([387.63, 368.25, 213.2, -412.37, -309.28, -247.42]);
    expect(warning).toBe(
      'Balances adjusted by $60.00 to resolve imbalance (distributed proportionally)',
    );
  });

  it('balanced table is untouched', () => {
    const { balances, warning } = spreadImbalance([bal('A', 50), bal('B', -50)]);
    expect(nets(balances)).toEqual([50, -50]);
    expect(warning).toBeUndefined();
  });

  it('computes each share in the same operation order as the server', () => {
    // C++ computes imbalance * (|b| / sum). (imbalance * |b|) / sum lands on the other
    // side of a half-cent here: 11.15 instead of the server's 11.16.
    const { balances } = spreadImbalance([bal('A', 133.86), bal('B', -11.63), bal('C', 133.63)]);
    expect(nets(balances)).toEqual([11.16, -22.29, 11.14]);
  });

  it('does not mutate input', () => {
    const input = phil();
    const spread = spreadImbalance(input).balances;
    roundAndAbsorb(spread, 5);
    expect(input[0].netBalance).toBe(400);
    expect(spread[0].netBalance).toBe(387.63);
  });
});

describe('roundAndAbsorb (port of roundBalancesToDollars)', () => {
  it('rounds and absorbs the bug-357 table', () => {
    const { balances, warning } = roundAndAbsorb(spreadImbalance(phil()).balances, 5);
    expect(nets(balances)).toEqual([380, 370, 215, -410, -310, -245]);
    expect(nets(balances).reduce((s, n) => s + n, 0)).toBe(0);
    expect(warning).toBe('Balances rounded to $5 increments for easier cash payments');
  });

  it('tie goes to the first', () => {
    const { balances } = roundAndAbsorb([bal('A', 3), bal('B', 3), bal('C', -6)], 5);
    expect(nets(balances)).toEqual([0, 5, -5]);
  });

  it('no winner to absorb', () => {
    expect(() => roundAndAbsorb([bal('A', 1), bal('B', -2)], 5)).not.toThrow();
    expect(nets(roundAndAbsorb([bal('A', 1), bal('B', -2)], 5).balances)).toEqual([0, 0]);
  });

  it('leaves the leftover in place when nobody is positive after rounding', () => {
    // -3 → -5, 1 → 0: error -5, no positive balance to take it (server: maxWin stays 0).
    const { balances } = roundAndAbsorb([bal('A', -3), bal('B', 1)], 5);
    expect(nets(balances)).toEqual([-5, 0]);
  });

  it('Exact unit only absorbs the cent residual', () => {
    // Balanced table: nothing to absorb. (Exact always runs after spreadImbalance, so the absorb
    // only ever sees a few cents; phil() is $60 off and is not a valid input here.)
    const table = [bal('A', 50), bal('B', -20), bal('C', -30)];
    const { balances, warning } = roundAndAbsorb(table, 0);
    expect(nets(balances)).toEqual([50, -20, -30]);
    expect(warning).toBeUndefined();
  });

  it('negative half rounds away from zero', () => {
    const { balances } = roundAndAbsorb([bal('A', 12.5), bal('B', -12.5)], 5);
    expect(nets(balances)).toEqual([15, -15]);
  });
});

// Port of the server's Exact-mode step (backend absorbCentResidual, finding 1.4). Same tables as
// backend/tests/solver_test.cpp.
describe('absorbCentResidual (port of the server Exact step)', () => {
  it('absorbs a 1-cent table', () => {
    expect(nets(absorbCentResidual([bal('A', 10.01), bal('B', -10)]))).toEqual([10, -10]);
  });

  it('first of tied winners absorbs', () => {
    expect(
      nets(absorbCentResidual([bal('A', 10), bal('B', 10), bal('C', 10), bal('D', -30.01)])),
    ).toEqual([10.01, 10, 10, -30.01]);
  });

  it('zeroes a 1-cent player before summing', () => {
    expect(nets(absorbCentResidual([bal('A', 5), bal('B', -4.99), bal('C', -0.01)]))).toEqual([
      4.99, -4.99, 0,
    ]);
  });

  it('leaves the leftover with no winner', () => {
    expect(nets(absorbCentResidual([bal('A', -0.5), bal('B', 0.01)]))).toEqual([-0.5, 0]);
  });

  it('matches the server on the multi-cent table', () => {
    const table = [
      ...['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(n => bal(n, 10)),
      bal('H', -70.21),
    ];
    const { balances } = roundAndAbsorb(spreadImbalance(table).balances, 0);
    expect(nets(balances)).toEqual([10.04, 10.01, 10.01, 10.01, 10.01, 10.01, 10.01, -70.1]);
  });

  it('rounds negative half-cents away from zero like the server llround', () => {
    expect(nets(absorbCentResidual([bal('A', 0.125), bal('B', -0.125)]))).toEqual([0.13, -0.13]);
  });

  it('does not mutate input', () => {
    const input = [bal('A', 10.01), bal('B', -10)];
    absorbCentResidual(input);
    expect(nets(input)).toEqual([10.01, -10]);
  });

  it('spread then absorb matches the server on RESIDUAL', () => {
    const table = [bal('A', 10), bal('B', 10), bal('C', 10), bal('D', -30.03)];
    const { balances } = roundAndAbsorb(spreadImbalance(table).balances, 0);
    expect(nets(balances)).toEqual([10.01, 10, 10, -30.01]);
  });
});
