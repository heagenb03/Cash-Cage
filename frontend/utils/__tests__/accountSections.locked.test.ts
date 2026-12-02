import { visibleRecords } from '@/utils/accountSections';
import { RECORD_ORDER, type RecordId, type TableRecord } from '@/utils/tableStats';

const rec = (id: RecordId, extra: Partial<TableRecord> = {}): TableRecord => ({
  id,
  savedPlayerId: `sp-${id}`,
  name: `Name ${id}`,
  value: 10,
  ...extra,
});

describe('visibleRecords with locked stats', () => {
  it('keeps locked records and a missing free record lets a locked one into the first 3', () => {
    const input = (['biggestNight', 'upMost', 'downMost', 'hotStreak'] as RecordId[]).map((id) =>
      rec(id),
    );
    expect(visibleRecords(input, false).map((r) => r.id)).toEqual([
      'biggestNight',
      'upMost',
      'downMost',
      'hotStreak',
    ]);
  });

  it('sorts by RECORD_ORDER and does not mutate input', () => {
    const input = [...RECORD_ORDER].reverse().map((id) => rec(id));
    const before = input.map((r) => r.id);
    expect(visibleRecords(input, false).map((r) => r.id)).toEqual(RECORD_ORDER);
    expect(input.map((r) => r.id)).toEqual(before);
  });
});
