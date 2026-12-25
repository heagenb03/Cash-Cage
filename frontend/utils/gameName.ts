export const LEGACY_DEFAULT_GAME_NAME = 'Untitled Game';

type DateLike = Date | string | number;

/** Default name for a new game: its date, e.g. "Thu, Dec 24". */
export function defaultGameName(date: DateLike): string {
  return new Date(date).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function isDefaultDateName(name: string, date: DateLike): boolean {
  return name === defaultGameName(date);
}

/** True for the legacy "Untitled Game" or the date default. */
export function isPlaceholderName(name: string, date: DateLike): boolean {
  return name === LEGACY_DEFAULT_GAME_NAME || isDefaultDateName(name, date);
}

/** The date default carries no year; hide a repeated date line only within the current year. */
export function shouldHideRepeatedDate(name: string, date: DateLike, now?: Date): boolean {
  return (
    isDefaultDateName(name, date) &&
    new Date(date).getFullYear() === (now ?? new Date()).getFullYear()
  );
}
