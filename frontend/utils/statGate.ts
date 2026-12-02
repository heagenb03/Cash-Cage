import type { RecordId } from '@/utils/tableStats';

export type StatId =
  | RecordId
  | 'leaderboard'
  | 'account.chart'
  | 'sheet.summary'
  | 'sheet.averages'
  | 'sheet.streaks'
  | 'sheet.chart'
  | 'sheet.history';

/** How a stat presents: shown plainly, shown with a Pro tag (trial), or paywalled. */
export type StatAccess = 'open' | 'tagged' | 'locked';

/** Stats free users get. Every other StatId is Pro. */
export const FREE_STATS: ReadonlySet<StatId> = new Set<StatId>([
  'biggestNight',
  'worstNight',
  'upMost',
  'leaderboard',
  'account.chart',
  'sheet.summary',
]);

/**
 * Paid Pro sees everything open. Trial users see Pro stats tagged. Free users
 * see Pro stats locked. Free stats are always open.
 */
export function statAccess(id: StatId, isPro: boolean, isTrialing: boolean): StatAccess {
  if (FREE_STATS.has(id)) return 'open';
  if (!isPro) return 'locked';
  return isTrialing ? 'tagged' : 'open';
}

/** True when a free user is paywalled out of this stat. */
export function isStatLocked(id: StatId, isPro: boolean): boolean {
  return !isPro && !FREE_STATS.has(id);
}

/** "HOT STREAK" -> "Hot streak" */
export function sentenceCase(label: string): string {
  const lower = label.toLowerCase();
  return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
}

/** Paywall copy, e.g. "HOT STREAK" -> "Hot streak is a Pro stat. Upgrade to see it." */
export function proStatMessage(label: string): string {
  return `${sentenceCase(label)} is a Pro stat. Upgrade to see it.`;
}
