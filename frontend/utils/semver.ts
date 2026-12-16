const VERSION_RE = /^\d+(\.\d+){0,2}$/;

function parse(v: string): number[] | null {
  if (typeof v !== 'string' || !VERSION_RE.test(v)) return null;
  const parts = v.split('.').map(Number);
  while (parts.length < 3) parts.push(0);
  return parts;
}

/** Negative / 0 / positive like a comparator; null when either side is malformed. */
export function compareVersions(a: string, b: string): number | null {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/**
 * True only when both versions parse and current < min. Every other case
 * (no min, malformed min, unknown current) fails open so nobody is locked out.
 */
export function isUpdateRequired(current: string, min: string | null): boolean {
  if (min === null) return false;
  const cmp = compareVersions(current, min);
  return cmp !== null && cmp < 0;
}
