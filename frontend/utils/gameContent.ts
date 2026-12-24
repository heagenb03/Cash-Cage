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
 * unchanged, so React state keeps its references. Returns `prev` itself when nothing differs.
 */
export function reuseUnchanged(prev: Game[], next: Game[]): Game[] {
  return mergeRemoteGames(prev, next, new Set());
}

/**
 * The games state after a load applies `incoming` (its local snapshot or its server merge).
 * `editedSince` holds the ids edited here (created, changed, deleted) since that load began:
 * the load read storage before those edits' writes, so its copy can be the pre-edit one.
 * - An edited id keeps the state copy, or stays gone when state no longer has it.
 * - Otherwise unchanged games keep their objects, changed ones take the incoming copy, new
 *   ones are added, and games missing from `incoming` go.
 * Returns `prev` itself when nothing differs.
 */
export function mergeRemoteGames(
  prev: Game[],
  incoming: Game[],
  editedSince: ReadonlySet<string>,
): Game[] {
  const prevById = new Map(prev.map(g => [g.id, g]));
  const incomingIds = new Set(incoming.map(g => g.id));
  const out: Game[] = [];
  for (const m of incoming) {
    const p = prevById.get(m.id);
    if (editedSince.has(m.id)) {
      if (p) out.push(p);
      continue;
    }
    out.push(p && sameGameContent(p, m) ? p : m);
  }
  for (const p of prev) {
    if (!incomingIds.has(p.id) && editedSince.has(p.id)) out.push(p);
  }
  const unchanged = out.length === prev.length && out.every((g, i) => g === prev[i]);
  return unchanged ? prev : out;
}

/** The active game after a load applies `incoming`, by the same rule as mergeRemoteGames. */
export function pickActiveGame(
  prev: Game | null,
  incoming: Game[],
  editedSince: ReadonlySet<string>,
): Game | null {
  if (!prev) return null;
  if (editedSince.has(prev.id)) return prev;
  const m = incoming.find(g => g.id === prev.id);
  if (!m) return null;
  return sameGameContent(prev, m) ? prev : m;
}
