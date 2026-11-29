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

/**
 * Gate seam for item B stats. Every stat is unlocked for now: the free/Pro
 * split is decided in a later item B chat. Callers route through this so that
 * decision becomes a one-file change.
 */
export function isStatLocked(_id: StatId, _isPro: boolean): boolean {
  return false;
}
