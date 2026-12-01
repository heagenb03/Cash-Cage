/** Widest the content column grows on tablets; phones (all under this) are unaffected. */
export const CONTENT_MAX_WIDTH = 640;

/** The window width, capped at the content column width. */
export function contentWidth(windowWidth: number): number {
  return Math.min(windowWidth, CONTENT_MAX_WIDTH);
}
