import { summaryRecord } from '@/utils/accountSections';
import { RECORD_ORDER, type RecordId, type TableRecord } from '@/utils/tableStats';

const mockLocked = new Set<string>();
jest.mock('@/utils/statGate', () => ({
  isStatLocked: (id: string) => mockLocked.has(id),
}));

const rec = (id: RecordId, extra: Partial<TableRecord> = {}): TableRecord => ({
  id,
  savedPlayerId: `sp-${id}`,
  name: `Name ${id}`,
  value: 10,
  ...extra,
});

beforeEach(() => mockLocked.clear());

describe('summaryRecord with locked stats', () => {
  it('skips a locked active record and excludes it from the count', () => {
    mockLocked.add('hotStreak');
    const out = summaryRecord(
      [rec('mostGames'), rec('hotStreak', { active: true }), rec('worstNight')],
      false,
    );
    expect(out?.record.id).toBe('worstNight');
    expect(out?.visibleCount).toBe(2);
  });

  it('returns null when every record is locked', () => {
    RECORD_ORDER.forEach((id) => mockLocked.add(id));
    expect(summaryRecord(RECORD_ORDER.map((id) => rec(id)), false)).toBeNull();
  });
});
