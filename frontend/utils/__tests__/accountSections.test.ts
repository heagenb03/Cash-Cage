import {
  SECTIONS_OPEN,
  parseSectionsCollapsed,
  summaryRecord,
} from '@/utils/accountSections';
import { formatRecordValue } from '@/utils/recordFormat';
import { createCurrencyFormatters } from '@/utils/currencyFormat';
import type { RecordId, TableRecord } from '@/utils/tableStats';

const rec = (id: RecordId, extra: Partial<TableRecord> = {}): TableRecord => ({
  id,
  savedPlayerId: `sp-${id}`,
  name: `Name ${id}`,
  value: 10,
  ...extra,
});

describe('parseSectionsCollapsed', () => {
  it.each([null, 'not json', '[]', 'null', '{"records":"yes"}', '42', '"str"'])(
    'treats %p as both open',
    (raw) => {
      expect(parseSectionsCollapsed(raw)).toEqual(SECTIONS_OPEN);
    },
  );

  it('reads a well-formed value', () => {
    expect(parseSectionsCollapsed('{"records":true,"leaderboard":false}')).toEqual({
      records: true,
      leaderboard: false,
    });
    expect(parseSectionsCollapsed('{"records":false,"leaderboard":true}')).toEqual({
      records: false,
      leaderboard: true,
    });
  });

  it('defaults a missing field to open', () => {
    expect(parseSectionsCollapsed('{"records":true}')).toEqual({
      records: true,
      leaderboard: false,
    });
  });

  it('SECTIONS_OPEN is both open', () => {
    expect(SECTIONS_OPEN).toEqual({ records: false, leaderboard: false });
  });
});

describe('summaryRecord', () => {
  it('returns null for no records', () => {
    expect(summaryRecord([], false)).toBeNull();
  });

  it('prefers an active record', () => {
    const out = summaryRecord(
      [rec('biggestNight'), rec('hotStreak', { active: true }), rec('mostGames')],
      false,
    );
    expect(out?.record.id).toBe('hotStreak');
    expect(out?.visibleCount).toBe(3);
  });

  it('falls back to the first record in RECORD_ORDER, not array order', () => {
    const out = summaryRecord([rec('mostGames'), rec('biggestNight')], false);
    expect(out?.record.id).toBe('biggestNight');
    expect(out?.visibleCount).toBe(2);
  });

  it('picks the first active record in RECORD_ORDER when several are active', () => {
    const out = summaryRecord(
      [rec('coldStreak', { active: true }), rec('hotStreak', { active: true })],
      false,
    );
    expect(out?.record.id).toBe('hotStreak');
  });
});

describe('formatRecordValue', () => {
  const fmt = createCurrencyFormatters('USD');

  it('formats counts and percentages', () => {
    expect(formatRecordValue(rec('hotStreak', { value: 4 }), fmt)).toBe('4 in a row');
    expect(formatRecordValue(rec('mostGames', { value: 1 }), fmt)).toBe('1 game');
    expect(formatRecordValue(rec('mostGames', { value: 3 }), fmt)).toBe('3 games');
    expect(formatRecordValue(rec('sharpest', { value: 0.666 }), fmt)).toBe('67%');
  });
});
