export type PlanKey = 'monthly' | 'annual' | 'lifetime';

/**
 * Percent saved by paying annually instead of 12 months. Currency-free: takes raw
 * numbers in the same (store) currency. Null when either price is missing/<=0
 * or the saving is not positive.
 */
export function annualSavePercent(
  monthlyPrice: number | null,
  annualPrice: number | null,
): number | null {
  if (monthlyPrice == null || annualPrice == null) return null;
  if (!(monthlyPrice > 0) || !(annualPrice > 0)) return null;
  const percent = Math.round((1 - annualPrice / (monthlyPrice * 12)) * 100);
  return percent > 0 ? percent : null;
}

/**
 * Renewal disclosure line. `priceString` is the store's already-formatted price.
 */
export function renewalLine(
  plan: PlanKey,
  priceString: string | null,
  os: 'ios' | 'android' | string,
): string | null {
  if (plan === 'lifetime') return 'One payment. Never renews.';
  if (priceString == null) return null;
  const store = os === 'android' ? 'Google Play' : 'App Store';
  const period = plan === 'monthly' ? 'month' : 'year';
  return `Renews at ${priceString}/${period} until you cancel in ${store} settings.`;
}
