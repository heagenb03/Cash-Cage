import {
  LEGACY_DEFAULT_GAME_NAME,
  defaultGameName,
  isDefaultDateName,
  isPlaceholderName,
  readoutDatePrefix,
  shouldHideRepeatedDate,
} from '../gameName';

const d = new Date(2026, 11, 24, 23, 59);

describe('gameName', () => {
  it('formats the default name from the given date', () => {
    expect(defaultGameName(d)).toBe('Thu, Dec 24');
  });

  it('accepts a string or number date', () => {
    expect(defaultGameName(new Date(2026, 11, 24, 23, 59).toISOString() as unknown as Date)).toBe('Thu, Dec 24');
    expect(defaultGameName(d.getTime() as unknown as Date)).toBe('Thu, Dec 24');
  });

  it('isDefaultDateName matches only the exact date default', () => {
    expect(isDefaultDateName('Thu, Dec 24', d)).toBe(true);
    expect(isDefaultDateName('Friday Night Poker', d)).toBe(false);
    expect(isDefaultDateName('12/24', d)).toBe(false);
  });

  it('isPlaceholderName covers legacy and date defaults', () => {
    expect(LEGACY_DEFAULT_GAME_NAME).toBe('Untitled Game');
    expect(isPlaceholderName('Untitled Game', d)).toBe(true);
    expect(isPlaceholderName('Thu, Dec 24', d)).toBe(true);
    expect(isPlaceholderName("Bob's game", d)).toBe(false);
  });

  it('shouldHideRepeatedDate only hides a matching default in the same year', () => {
    expect(shouldHideRepeatedDate('Thu, Dec 24', d, new Date(2026, 11, 30))).toBe(true);
    expect(shouldHideRepeatedDate('Thu, Dec 24', d, new Date(2027, 0, 2))).toBe(false);
    expect(shouldHideRepeatedDate('Thu, Dec 23', d, new Date(2026, 11, 30))).toBe(false);
  });
});

describe('readoutDatePrefix (chart readouts)', () => {
  const year = new Date().getFullYear();
  const current = new Date(year, 2, 4, 12);
  const previous = new Date(year - 1, 2, 4, 12);

  it('drops the date for a date-named current-year game', () => {
    expect(readoutDatePrefix(defaultGameName(current), current)).toBe('');
  });

  it('keeps the date for a custom name', () => {
    expect(readoutDatePrefix('Friday Night', current)).toBe(`Mar 4, ${year} \u00B7 `);
  });

  it('keeps the date for a date-named game from a previous year', () => {
    expect(readoutDatePrefix(defaultGameName(previous), previous)).toBe(`Mar 4, ${year - 1} \u00B7 `);
  });
});
