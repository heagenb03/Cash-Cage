import { visibleRecords } from '@/utils/accountSections';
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

describe('visibleRecords with locked stats', () => {
  it('drops a locked record so the next one moves into the first 3', () => {
    mockLocked.add('worstNight');
    const input = (['biggestNight', 'worstNight', 'upMost', 'downMost'] as RecordId[]).map((id) =>
      rec(id),
    );
    expect(
      visibleRecords(input, false)
        .slice(0, 3)
        .map((r) => r.id),
    ).toEqual(['biggestNight', 'upMost', 'downMost']);
  });

  it('returns [] when every record is locked', () => {
    RECORD_ORDER.forEach((id) => mockLocked.add(id));
    expect(visibleRecords(RECORD_ORDER.map((id) => rec(id)), false)).toEqual([]);
  });
});
