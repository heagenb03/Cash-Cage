import type { PlayerBalance, PreferredPayment, Settlement } from '@/types/game';

/** Bundled sample night shown to new users. Amounts are USD; see utils/sampleGame.ts for scaling. */
export const SAMPLE_GAME_NAME = 'Friday Night';

const row = (
  playerId: string,
  playerName: string,
  totalBuyins: number,
  totalCashouts: number,
): PlayerBalance => ({
  playerId,
  playerName,
  totalBuyins,
  totalCashouts,
  netBalance: totalCashouts - totalBuyins,
});

export const SAMPLE_BALANCES_USD: readonly PlayerBalance[] = [
  row('s1', 'Alex', 100, 245),
  row('s2', 'Jordan', 80, 120),
  row('s3', 'Morgan', 75, 100),
  row('s4', 'Casey', 50, 0),
  row('s5', 'Sam', 60, 0),
  row('s6', 'Riley', 115, 15),
];

/** 5 payments: no proper subset of the nets sums to 0, so 5 is the minimum for 6 players. */
export const SAMPLE_SETTLEMENTS_USD: readonly Settlement[] = [
  { from: 'Riley', to: 'Alex', amount: 100 },
  { from: 'Casey', to: 'Alex', amount: 45 },
  { from: 'Casey', to: 'Morgan', amount: 5 },
  { from: 'Sam', to: 'Jordan', amount: 40 },
  { from: 'Sam', to: 'Morgan', amount: 20 },
];

/** Sample payment handles for the three winners, keyed by player name. */
export const SAMPLE_PAYMENTS: ReadonlyArray<[string, PreferredPayment]> = [
  ['Alex', { method: 'venmo', handle: 'sample-alex' }],
  ['Jordan', { method: 'cashapp', handle: 'samplejordan' }],
  ['Morgan', { method: 'paypal', handle: 'samplemorgan' }],
];
