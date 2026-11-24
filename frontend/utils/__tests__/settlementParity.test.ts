import { PlayerBalance } from '@/types/game';
import { spreadImbalance, roundAndAbsorb } from '@/utils/settlementParity';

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

  it('Exact unit is a no-op', () => {
    const { balances, warning } = roundAndAbsorb(phil(), 0);
    expect(nets(balances)).toEqual(nets(phil()));
    expect(warning).toBeUndefined();
  });

  it('negative half rounds away from zero', () => {
    const { balances } = roundAndAbsorb([bal('A', 12.5), bal('B', -12.5)], 5);
    expect(nets(balances)).toEqual([15, -15]);
  });
});
