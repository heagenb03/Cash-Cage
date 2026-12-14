/** True when a new usage session should begin: never backgrounded, or away for at least `gapMs`. */
export function shouldStartSession(
  backgroundedAt: number | null,
  now: number,
  gapMs: number,
): boolean {
  if (backgroundedAt === null) return true;
  return now - backgroundedAt >= gapMs;
}

const DAY_MS = 86_400_000;

/** Whole days since `lastOpen` (floored, never negative), or null when there was no previous open. */
export function daysBetween(lastOpen: number | null, now: number): number | null {
  if (lastOpen === null) return null;
  return Math.max(0, Math.floor((now - lastOpen) / DAY_MS));
}
