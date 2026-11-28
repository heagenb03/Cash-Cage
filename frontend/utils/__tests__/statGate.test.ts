import { isStatLocked, StatId } from '@/utils/statGate';
import { RECORD_ORDER } from '@/utils/tableStats';

const ALL_IDS: StatId[] = [
  ...RECORD_ORDER,
  'leaderboard',
  'sheet.summary',
  'sheet.averages',
  'sheet.streaks',
  'sheet.chart',
  'sheet.history',
];

describe('isStatLocked', () => {
  it('is false for every id, for free and Pro', () => {
    for (const id of ALL_IDS) {
      expect(isStatLocked(id, false)).toBe(false);
      expect(isStatLocked(id, true)).toBe(false);
    }
  });
});
