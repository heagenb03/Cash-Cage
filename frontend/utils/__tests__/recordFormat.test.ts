import { formatRecordValue, recordValueColor } from '@/utils/recordFormat';
import { createCurrencyFormatters } from '@/utils/currencyFormat';
import type { RecordId, TableRecord } from '@/utils/tableStats';

const rec = (id: RecordId, value: number): TableRecord => ({
  id,
  savedPlayerId: `sp-${id}`,
  name: `Name ${id}`,
  value,
});

const fmt = createCurrencyFormatters('USD');

describe('streak records', () => {
  it('format as W<n> / L<n>, including a 1-game streak', () => {
    expect(formatRecordValue(rec('hotStreak', 3), fmt)).toBe('W3');
    expect(formatRecordValue(rec('hotStreak', 1), fmt)).toBe('W1');
    expect(formatRecordValue(rec('coldStreak', 1), fmt)).toBe('L1');
    expect(formatRecordValue(rec('coldStreak', 4), fmt)).toBe('L4');
  });

  it('are colored statUp / statDown', () => {
    expect(recordValueColor(rec('hotStreak', 3))).toBe('#4CAF50');
    expect(recordValueColor(rec('coldStreak', 1))).toBe('#DE6170');
  });

  it('mostGames and sharpest stay uncolored', () => {
    expect(recordValueColor(rec('mostGames', 5))).toBeUndefined();
    expect(recordValueColor(rec('sharpest', 0.5))).toBeUndefined();
  });
});
