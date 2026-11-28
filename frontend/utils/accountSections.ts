import { isStatLocked } from '@/utils/statGate';
import { RECORD_ORDER, type TableRecord } from '@/utils/tableStats';

/** Base key; stored per account at `cc.accountSectionsCollapsed:<uid>` via prefKeyFor. */
export const ACCOUNT_SECTIONS_KEY = 'cc.accountSectionsCollapsed';

/** Leaderboard rows shown before "Show all N". */
export const LEADERBOARD_PREVIEW = 5;

export interface SectionsCollapsed {
  records: boolean;
  leaderboard: boolean;
}

export const SECTIONS_OPEN: SectionsCollapsed = Object.freeze({
  records: false,
  leaderboard: false,
});

/** Missing, unparseable or wrongly shaped input means open. */
export function parseSectionsCollapsed(raw: string | null): SectionsCollapsed {
  if (raw == null) return SECTIONS_OPEN;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return SECTIONS_OPEN;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return SECTIONS_OPEN;
  }
  const obj = parsed as Record<string, unknown>;
  return {
    records: obj.records === true,
    leaderboard: obj.leaderboard === true,
  };
}

/**
 * The record a collapsed Table records row names: the first visible active
 * record in RECORD_ORDER, else the first visible one. Locked stats are never
 * named or counted. Null when nothing is visible.
 */
export function summaryRecord(
  records: TableRecord[],
  isPro: boolean,
): { record: TableRecord; visibleCount: number } | null {
  const visible = records
    .filter((r) => !isStatLocked(r.id, isPro))
    .sort((a, b) => RECORD_ORDER.indexOf(a.id) - RECORD_ORDER.indexOf(b.id));
  if (visible.length === 0) return null;
  const record = visible.find((r) => r.active) ?? visible[0];
  return { record, visibleCount: visible.length };
}
