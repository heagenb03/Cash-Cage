import {
  previewSlice,
  showUpgradeCard,
  viewGameAction,
  visibleRecords,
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

describe('visibleRecords', () => {
  it('sorts by RECORD_ORDER, not array order, without mutating', () => {
    const input = [rec('sharpest'), rec('worstNight'), rec('biggestNight')];
    expect(visibleRecords(input, false).map((r) => r.id)).toEqual([
      'biggestNight',
      'worstNight',
      'sharpest',
    ]);
    expect(input[0].id).toBe('sharpest');
  });

  it('ignores active: an active streak is not moved forward', () => {
    const out = visibleRecords([rec('hotStreak', { active: true }), rec('mostGames')], false);
    expect(out.map((r) => r.id)).toEqual(['mostGames', 'hotStreak']);
  });
});

describe('previewSlice', () => {
  it('collapsed shows the first limit and reports more', () =>
    expect(previewSlice([1, 2, 3, 4], false, 3)).toEqual({ shown: [1, 2, 3], total: 4, hasMore: true }));

  it('expanded shows all and still reports more', () =>
    expect(previewSlice([1, 2, 3, 4], true, 3)).toEqual({
      shown: [1, 2, 3, 4],
      total: 4,
      hasMore: true,
    }));

  it('exactly limit has no more in either state', () => {
    expect(previewSlice([1, 2, 3], false, 3).hasMore).toBe(false);
    expect(previewSlice([1, 2, 3], true, 3).hasMore).toBe(false);
  });

  it('expanded with fewer than limit has no more', () =>
    expect(previewSlice([1, 2], true, 3)).toEqual({ shown: [1, 2], total: 2, hasMore: false }));
});

describe('formatRecordValue', () => {
  const fmt = createCurrencyFormatters('USD');

  it('formats counts and percentages', () => {
    expect(formatRecordValue(rec('hotStreak', { value: 4 }), fmt)).toBe('W4');
    expect(formatRecordValue(rec('mostGames', { value: 1 }), fmt)).toBe('1 game');
    expect(formatRecordValue(rec('mostGames', { value: 3 }), fmt)).toBe('3 games');
    expect(formatRecordValue(rec('sharpest', { value: 0.666 }), fmt)).toBe('67%');
  });
});

describe('showUpgradeCard', () => {
  it.each([
    [false, false, false, false],
    [false, false, true, true],
    [true, true, true, true],
    [true, false, true, false],
  ])('isPro=%s isTrialing=%s tierKnown=%s -> %s', (isPro, isTrialing, tierKnown, expected) => {
    expect(showUpgradeCard(isPro, isTrialing, tierKnown)).toBe(expected);
  });
});

describe('viewGameAction', () => {
  it.each([
    [false, false, true, 'open'],
    [false, false, false, 'none'],
    [false, true, false, 'paywall'],
    [true, false, false, 'open'],
  ])('isPro=%s tierKnown=%s visibleToFree=%s -> %s', (isPro, tierKnown, visible, expected) => {
    expect(viewGameAction(isPro, tierKnown, visible)).toBe(expected);
  });
});
