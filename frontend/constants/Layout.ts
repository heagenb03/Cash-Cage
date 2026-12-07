/**
 * Widest the player sheet and Link past games picker grow on tablets; pages fill the width.
 * Phones (all under this) are unaffected.
 */
export const CONTENT_MAX_WIDTH = 640;

/** The window width, capped at the content column width. */
export function contentWidth(windowWidth: number): number {
  return Math.min(windowWidth, CONTENT_MAX_WIDTH);
}
