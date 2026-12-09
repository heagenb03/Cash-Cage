import { RECORD_ORDER, type TableRecord } from '@/utils/tableStats';

/** Leaderboard rows shown before "Show all N". */
export const LEADERBOARD_PREVIEW = 5;

/** Table records shown before "Show all N". */
export const RECORDS_PREVIEW = 3;

/** Per section: true when the user chose "Show all". */
export interface SectionsExpanded {
  records: boolean;
  leaderboard: boolean;
}

export const SECTIONS_PREVIEW: SectionsExpanded = Object.freeze({
  records: false,
  leaderboard: false,
});

/**
 * Records the account page shows, in fixed RECORD_ORDER (an active streak is never
 * moved forward). Locked records are kept; callers render them gated. Does not mutate input.
 */
export function visibleRecords(records: TableRecord[], _isPro: boolean): TableRecord[] {
  return [...records].sort((a, b) => RECORD_ORDER.indexOf(a.id) - RECORD_ORDER.indexOf(b.id));
}

/**
 * What a previewed section shows. `hasMore` is the same in both states, so the
 * "Show all N" / "Show fewer" link exists exactly when the list exceeds `limit`.
 */
export function previewSlice<T>(
  items: readonly T[],
  expanded: boolean,
  limit: number,
): { shown: T[]; total: number; hasMore: boolean } {
  const total = items.length;
  return {
    shown: expanded ? items.slice() : items.slice(0, limit),
    total,
    hasMore: total > limit,
  };
}

/**
 * The Account upgrade card shows for free and trial users, and only once the tier is
 * known: before that `isPro` is false for a paid Pro too, so the card would flash.
 */
export function showUpgradeCard(isPro: boolean, isTrialing: boolean, tierKnown: boolean): boolean {
  return tierKnown && (isTrialing || !isPro);
}

export type ViewGameAction = 'open' | 'paywall' | 'none';

/**
 * What tapping "View game" on the Account chart does. A game free users may see opens;
 * otherwise nothing happens until the tier is known, and then it is the history paywall.
 */
export function viewGameAction(
  isPro: boolean,
  tierKnown: boolean,
  visibleToFree: boolean,
): ViewGameAction {
  if (isPro || visibleToFree) return 'open';
  return tierKnown ? 'paywall' : 'none';
}
