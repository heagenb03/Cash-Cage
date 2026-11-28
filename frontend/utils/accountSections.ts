import { isStatLocked } from '@/utils/statGate';
import { RECORD_ORDER, type TableRecord } from '@/utils/tableStats';

/** Base key; stored per account at `cc.accountSectionsExpanded:<uid>` via prefKeyFor. */
export const ACCOUNT_SECTIONS_KEY = 'cc.accountSectionsExpanded';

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

/** Missing, unparseable or wrongly shaped input means preview. Only literal `true` expands. */
export function parseSectionsExpanded(raw: string | null): SectionsExpanded {
  if (raw == null) return SECTIONS_PREVIEW;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return SECTIONS_PREVIEW;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return SECTIONS_PREVIEW;
  }
  const obj = parsed as Record<string, unknown>;
  return {
    records: obj.records === true,
    leaderboard: obj.leaderboard === true,
  };
}

/**
 * Records the account page may show: locked stats dropped, the rest in fixed
 * RECORD_ORDER (an active streak is never moved forward). Does not mutate input.
 */
export function visibleRecords(records: TableRecord[], isPro: boolean): TableRecord[] {
  return records
    .filter((r) => !isStatLocked(r.id, isPro))
    .sort((a, b) => RECORD_ORDER.indexOf(a.id) - RECORD_ORDER.indexOf(b.id));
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
