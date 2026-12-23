import type { Game } from '@/types/game';

/**
 * Structural equality for game data from two sources (AsyncStorage and Firestore). Dates
 * compare by instant, and a key whose value is undefined counts as absent:
 * deserializeFirestoreGame writes `savedPlayerId: undefined` where the stored copy has no key.
 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const aKeys = Object.keys(ao).filter(k => ao[k] !== undefined);
  const bKeys = Object.keys(bo).filter(k => bo[k] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(k => deepEqual(ao[k], bo[k]));
}

/**
 * True when two copies of a game hold the same content. The top-level `syncedAt` is left
 * out: the local copy's is always one server ack stale (see syncService.ts), so it differs
 * from the server's after every confirmed write without any content change.
 */
export function sameGameContent(a: Game, b: Game): boolean {
  const { syncedAt: _a, ...restA } = a;
  const { syncedAt: _b, ...restB } = b;
  return deepEqual(restA, restB);
}

/**
 * `next`, with each game replaced by the `prev` object of the same id when its content is
 * unchanged, so React state keeps its references. Returns `prev` itself when every game was
 * reused in the same order.
 */
export function reuseUnchanged(prev: Game[], next: Game[]): Game[] {
  const byId = new Map(prev.map(g => [g.id, g]));
  let allReused = next.length === prev.length;
  const out = next.map((g, i) => {
    const old = byId.get(g.id);
    if (old && sameGameContent(old, g)) {
      if (prev[i] !== old) allReused = false;
      return old;
    }
    allReused = false;
    return g;
  });
  return allReused ? prev : out;
}
