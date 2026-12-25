import { formatShortDate } from '@/utils/formatUtils';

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

/** " (2)", " (3)", ...: the suffix a second or later same-day game gets. No "(1)", no leading zero. */
const SAME_DAY_SUFFIX = /^ \(([2-9]|[1-9]\d+)\)$/;

/** The date default, alone or with a same-day suffix ("Thu, Dec 24 (2)"). */
export function isDefaultDateName(name: string, date: DateLike): boolean {
  const base = defaultGameName(date);
  if (name === base) return true;
  return name.startsWith(base) && SAME_DAY_SUFFIX.test(name.slice(base.length));
}

/** The date default if no game has it, else the lowest free "(n)" from 2 up. Matches names exactly. */
export function nextDefaultGameName(date: DateLike, takenNames: Iterable<string>): string {
  const base = defaultGameName(date);
  const taken = new Set(takenNames);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} (${n})`)) n += 1;
  return `${base} (${n})`;
}

/**
 * The name a game gets when its title is left empty. A date-named game keeps its name: its editor opens empty,
 * so an empty blur is usually tap-and-dismiss, not a request to renumber. Anything else gets the next free
 * date name among `otherNames` (the other games' names, never this game's own).
 */
export function emptyTitleName(currentName: string, date: DateLike, otherNames: Iterable<string>): string {
  return isDefaultDateName(currentName, date) ? currentName : nextDefaultGameName(date, otherNames);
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

/** "Mar 4, 2026 · " for a chart readout, or '' when the name already is that date (same rule as GameCard). */
export function readoutDatePrefix(name: string, date: Date, now?: Date): string {
  return shouldHideRepeatedDate(name, date, now) ? '' : `${formatShortDate(date)} \u00B7 `;
}
