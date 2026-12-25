import {
  LEGACY_DEFAULT_GAME_NAME,
  defaultGameName,
  isDefaultDateName,
  isPlaceholderName,
  nextDefaultGameName,
  emptyTitleName,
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

  it('nextDefaultGameName picks the plain name, then the lowest free suffix', () => {
    expect(nextDefaultGameName(d, [])).toBe('Thu, Dec 24');
    expect(nextDefaultGameName(d, ['Thu, Dec 24'])).toBe('Thu, Dec 24 (2)');
    expect(nextDefaultGameName(d, ['Thu, Dec 24', 'Thu, Dec 24 (2)'])).toBe('Thu, Dec 24 (3)');
    expect(nextDefaultGameName(d, ['Thu, Dec 24', 'Thu, Dec 24 (3)'])).toBe('Thu, Dec 24 (2)');
    expect(nextDefaultGameName(d, ['Thu, Dec 24 (2)'])).toBe('Thu, Dec 24');
    expect(nextDefaultGameName(d, ['Tournament', 'Wed, Dec 23'])).toBe('Thu, Dec 24');
  });

  it('isDefaultDateName accepts a (n >= 2) suffix and nothing looser', () => {
    expect(isDefaultDateName('Thu, Dec 24 (2)', d)).toBe(true);
    expect(isDefaultDateName('Thu, Dec 24 (12)', d)).toBe(true);
    for (const n of [
      'Thu, Dec 24 (1)',
      'Thu, Dec 24 (0)',
      'Thu, Dec 24 (02)',
      'Thu, Dec 24 (2x)',
      'Thu, Dec 24(2)',
      'Thu, Dec 24 (2) ',
      'Wed, Dec 23 (2)',
    ]) {
      expect(isDefaultDateName(n, d)).toBe(false);
    }
  });

  it('emptyTitleName keeps a date name as is and gives others the next free date name', () => {
    // Tap-and-dismiss on a date-named game opens an empty field; it must not rename the game.
    expect(emptyTitleName('Thu, Dec 24 (2)', d, ['Tournament'])).toBe('Thu, Dec 24 (2)');
    expect(emptyTitleName('Thu, Dec 24', d, ['Thu, Dec 24'])).toBe('Thu, Dec 24');
    expect(emptyTitleName('Tournament', d, ['Thu, Dec 24'])).toBe('Thu, Dec 24 (2)');
    expect(emptyTitleName('Untitled Game', d, [])).toBe('Thu, Dec 24');
  });

  it('a suffixed default hides its date and is a placeholder', () => {
    expect(shouldHideRepeatedDate('Thu, Dec 24 (2)', d, new Date(2026, 11, 30))).toBe(true);
    expect(isPlaceholderName('Thu, Dec 24 (2)', d)).toBe(true);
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
