/**
 * Utility functions for formatting and displaying data
 */

import Colors from '@/constants/Colors';
import { M_PROMOTE } from './compactAmount';

/** Format a large count compactly: 0, 1, 42, 1.2k, 15k, 1M. Counts, not currency. */
export const formatStatNumber = (value: number): string => {
  // M_PROMOTE, not 1_000_000: at one decimal, anything from 999,950 up rounds
  // to "1000.0k". Shares the boundary with the currency formatter on purpose.
  if (value >= M_PROMOTE) return `${parseFloat((value / 1_000_000).toFixed(1))}M`;
  if (value >= 1_000) return `${parseFloat((value / 1_000).toFixed(1))}k`;
  return value.toFixed(0);
};

/** Format a date as "Mon YYYY" (e.g., "Jan 2026"). Always en-US. */
export const formatMonthYear = (date: Date): string => {
  if (isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

/**
 * Date only, en-US short form (e.g. "Jan 5, 2026"), matching GameCard and the
 * active screen. An invalid date returns `invalidFallback`.
 */
export const formatShortDate = (date: Date, invalidFallback = ''): string => {
  if (isNaN(date.getTime())) return invalidFallback;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

/** "Feb 2, 2026 – Mar 4, 2026"; one date when both ends fall on the same day. */
export const formatDayRange = (start: Date, end: Date, invalidFallback = ''): string => {
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return invalidFallback;
  const a = formatShortDate(start);
  const b = formatShortDate(end);
  return a === b ? a : `${a} – ${b}`;
};

/**
 * Returns color based on net balance value
 * @param netBalance - The player's net balance (positive = profit, negative = loss)
 * @returns Hex color string
 */
export const getNetBalanceColor = (netBalance: number): string => {
  if (netBalance > 0) return Colors.dark.statUp;  // Green for profit
  if (netBalance < 0) return Colors.dark.statDown;  // Red for loss
  return Colors.dark.statUp;                       // Green for break-even
};

/**
 * Net balance for display, e.g. "+$125.00", "-$1.5k", "$0.00".
 *
 * `formatCompact` carries the minus itself (it does not call Math.abs), so only
 * '+' is ever prepended here. Prepending '-' as well renders "--$1.5k".
 *
 * The formatter is injected rather than imported: jest-expo/node has no React
 * Native renderer, so anything reaching CurrencyProvider cannot be exercised at
 * all. Same technique as utils/compactAmount.ts.
 */
export const netBalanceDisplay = (
  netBalance: number,
  formatCompact: (n: number) => string,
): string => `${netBalance > 0 ? '+' : ''}${formatCompact(netBalance)}`;
