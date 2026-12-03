import type { CurrencyCode } from '@/constants/Currencies';
import { SAMPLE_BALANCES_USD, SAMPLE_SETTLEMENTS_USD } from '@/constants/sampleGame';
import { getDefaultTolerance } from '@/constants/Tolerances';
import type { PlayerBalance, Settlement } from '@/types/game';

/** Multiplier from the USD sample to `currency`, keyed off the currency's default tolerance (USD 2.5 = 1x). */
export function sampleScale(currency: CurrencyCode): number {
  return getDefaultTolerance(currency) / 2.5;
}

export function scaledSample(currency: CurrencyCode): {
  balances: PlayerBalance[];
  settlements: Settlement[];
  totalPot: number;
} {
  const k = sampleScale(currency);
  const balances = SAMPLE_BALANCES_USD.map((b) => ({
    ...b,
    totalBuyins: b.totalBuyins * k,
    totalCashouts: b.totalCashouts * k,
    netBalance: b.netBalance * k,
  }));
  const settlements = SAMPLE_SETTLEMENTS_USD.map((s) => ({ ...s, amount: s.amount * k }));
  const totalPot = balances.reduce((sum, b) => sum + b.totalBuyins, 0);
  return { balances, settlements, totalPot };
}
