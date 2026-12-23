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
 * True when two copies of a game hold the same content. Left out:
 * - `syncedAt`: the local copy's is always one server ack stale (see syncService.ts), so it
 *   differs from the server's after every confirmed write without any content change.
 * - `cachedSettlements` / `transactionHash`: GameService.cacheSettlements writes them onto the
 *   state object itself, and Firestore never stores them.
 * - `serverKnown`: a storage-only marker (confirmSave), never on the server copy.
 * `listsRepaired` stays in: keeping a flagged copy in state would write the flag back on the
 * next save, and saveGameToFirestore skips flagged games.
 */
export function sameGameContent(a: Game, b: Game): boolean {
  return deepEqual(comparable(a), comparable(b));
}

function comparable(g: Game): Record<string, unknown> {
  const { syncedAt: _s, cachedSettlements: _c, transactionHash: _h, serverKnown: _k, ...rest } = g;
  return rest;
}

/**
 * `next`, with each game replaced by the `prev` object of the same id when its content is
 * unchanged, so React state keeps its references. Returns `prev` itself when every game was
 * reused in the same order.
 */
export function reuseUnchanged(prev: Game[], next: Game[]): Game[] {
  return mergeQuietRefresh(prev, next, prev);
}

/**
 * The games state after a quiet refresh's merge lands. `start` is the state when the refresh
 * began. A game whose state object changed since then (edited or created here) keeps the
 * state copy: the merge read storage inside the lock, possibly before that edit's save got the
 * lock, so its copy can be the pre-edit one. A game deleted here since `start` is not brought
 * back. Otherwise: unchanged games keep their objects, changed ones take the merged copy, new
 * server games are added, and games the merge dropped go. Returns `prev` itself when nothing
 * differs.
 */
export function mergeQuietRefresh(prev: Game[], merged: Game[], start: readonly Game[]): Game[] {
  const startById = new Map(start.map(g => [g.id, g]));
  const prevById = new Map(prev.map(g => [g.id, g]));
  const mergedIds = new Set(merged.map(g => g.id));
  const out: Game[] = [];
  for (const m of merged) {
    const p = prevById.get(m.id);
    if (!p) {
      if (!startById.has(m.id)) out.push(m);
      continue;
    }
    if (startById.get(m.id) !== p) out.push(p);
    else out.push(sameGameContent(p, m) ? p : m);
  }
  for (const p of prev) {
    if (!mergedIds.has(p.id) && startById.get(p.id) !== p) out.push(p);
  }
  const unchanged = out.length === prev.length && out.every((g, i) => g === prev[i]);
  return unchanged ? prev : out;
}
