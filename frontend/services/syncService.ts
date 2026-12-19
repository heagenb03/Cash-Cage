import { Game, Player } from '@/types/game';
import { EntryRef, isLinkableEntry } from '@/utils/linkPastGames';
import { StorageService } from '@/services/storageService';
import {
  saveGameToFirestore,
  deleteGameFromFirestore,
  fetchGamesFromFirestore,
  isFirestoreOfflineError,
} from '@/services/firebaseService';
import { deleteSharedGame } from '@/services/sharedGameService';
import { GameService } from '@/services/gameService';

/** What a link changed, kept in memory so the same session can undo it. */
export interface LinkReceipt {
  savedPlayerId: string;
  changed: { ref: EntryRef; previous: string | undefined }[];
  games: Game[];
}

// ---------------------------------------------------------------------------
// SyncService — offline-first dual-write with background Firestore sync.
//
// Architecture:
//   - AsyncStorage is the source of truth for reads (always available offline).
//   - Firestore is synced in the background when the user is signed in.
//   - Conflict resolution: last-write-wins by syncedAt timestamp (falls back
//     to createdAt for games that have never been synced to Firestore), EXCEPT
//     for a game holding an unconfirmed local write — see below.
//
// Notes:
//   - saveGame / deleteGame read the current AsyncStorage state, mutate it,
//     and write it back. This is safe for sequential user-driven operations.
//   - Firestore writes are fire-and-forget — they never block the local operation
//     or surface errors to the user. A rejected write keeps its marker and goes back
//     into the outbox, which re-sends it with backoff (30s, 2m, then every 10m) and on
//     reconnect, until it is acknowledged.
//   - Unconfirmed writes are tracked in AsyncStorage, not just in memory, and are
//     re-sent on the next launch. syncedAt cannot rank them: the local copy's
//     syncedAt is always one server-ack stale (the server stamps it and nothing
//     reads that stamp back), so an OLDER remote routinely carries a NEWER
//     timestamp, and a merge that trusted it would delete the newer local edit.
//     A game with an unconfirmed write therefore beats a newer remote outright,
//     and the re-push then makes it the newest remote. The cost is deliberate: a
//     real edit made on another device in that window is overwritten. Losing a
//     buy-in during a live game is the worse outcome.
// ---------------------------------------------------------------------------

// Games with a local write/delete not yet confirmed in Firestore, ref-counted by
// number of in-flight writes. The background merge keeps the local version while a
// game's count is > 0 (the in-flight remote is stale for it). Ref-counting (not a
// plain Set) is required so that when a game gets rapid successive edits, the FIRST
// write's confirmation does not clear protection while a LATER write is still pending.
const pendingSaves = new Map<string, number>();
const pendingDeletes = new Map<string, number>();

// Share documents (/sharedGames/{shareId}) whose delete has not been acknowledged.
// shareIds, NOT gameIds, and a plain Set rather than a ref-counted Map: a game is
// deleted once, and this half guards nothing in the merge — no merge path reads
// /sharedGames.
//
// It exists purely for the OUTBOX below. The original markers covered
// /users/{uid}/games only, so once the local game row was gone the shareId was
// unrecoverable: a share delete that died with the process was never retried and
// the link kept serving player names, amounts, settlements and payment handles
// after the owner believed that deleting the game had revoked it.
const pendingSharedDeletes = new Set<string>();

// Both maps die with the process, and iOS reclaiming a suspended app is enough to kill
// it — no force-quit needed. An unconfirmed write that loses its protection is then
// destroyed by the very next merge, because mergeGames ranks the local copy by a
// syncedAt that is ALWAYS one server-ack stale (saveGameToFirestore strips syncedAt and
// lets the server stamp it, and nothing reads that stamp back), so an OLDER remote
// routinely carries a NEWER timestamp. StorageService.savePendingMutations is the
// durable twin that survives the restart.
//
// Ref counts are deliberately NOT persisted. Across a restart the in-flight writes are
// gone, so the only thing a marker has to answer is "did this game have an unconfirmed
// write when the process died" — a boolean. A hydrated marker enters the map at 1 and
// is cleared by its re-push ack.
//
// Game ids whose last send did not land in this process: restored from the durable store
// (writes whose process died) OR rejected this session (see requeue). ONLY these get
// re-pushed: a marker created in THIS process whose Firestore promise is still live will
// settle on its own, and pushing it again would ack twice and release protection while a
// later edit is still pending.
const outboxIds = new Set<string>();

// Share ids in the same state as outboxIds. Kept in their own set, not folded into
// outboxIds: that one holds gameIds, and flushOutbox sorts it by membership in
// pendingSaves / pendingDeletes — a shareId would match neither and be dropped from
// both lists. Draining it is NOT load-bearing the way the outboxIds drain is: a
// shared delete carries no ref count to ack away, and deleteDoc on an absent
// document resolves cleanly. It just stops a reconnect re-sync firing a second
// delete while the first is still in flight.
const outboxShareIds = new Set<string>();

// In-session retry of rejected sends. A rejected write keeps its marker (bug-384: the
// remote copy must never win over an unconfirmed edit), so without a retry it would sit
// protected and unsent until the next launch. 30s, 2m, then every 10m until acknowledged.
const RETRY_DELAYS_MS = [30_000, 120_000, 600_000] as const;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;

// The uid the durable markers belong to. Stamped on every persist and checked on
// hydrate: GameContext swallows a failed StorageService.clearAll() on user switch, and
// flushOutbox below PUSHES, so an unowned marker could write the previous account's
// game into the next account's collection.
let markerUid: string | null = null;

// The uid the durable markers have already been folded in for. Hydration is a
// once-per-uid job: after it runs, the in-memory maps are authoritative and the only
// new markers are ones this process wrote. Re-running it on every loadGames would put
// a storage-lock wait on the reconnect re-sync path — which sets loading=true and, if
// a save happens to hold the lock, holds the spinner up for no gain. loadGames did not
// touch the lock at all before this change.
let hydratedForUid: string | null = null;

function markPending(map: Map<string, number>, id: string): void {
  map.set(id, (map.get(id) ?? 0) + 1);
}

function unmarkPending(map: Map<string, number>, id: string): void {
  const remaining = (map.get(id) ?? 0) - 1;
  if (remaining > 0) map.set(id, remaining);
  else map.delete(id);
}

// Serialize AsyncStorage read-modify-write sequences. AsyncStorage has no
// transactions, so a concurrent saveGame and background merge can otherwise
// interleave across awaits and clobber each other. Ops run one at a time in
// submission order; a rejected op is isolated so it can't deadlock the chain.
let storageLock: Promise<unknown> = Promise.resolve();

/** True when the server has (or had) this game: a Firestore stamp or a local upload ack. */
export function isServerKnown(game: Game): boolean {
  return !!game.syncedAt || game.serverKnown === true;
}

export function withStorageLock<T>(op: () => Promise<T>): Promise<T> {
  const run = storageLock.then(op, op);
  storageLock = run.then(() => {}, () => {});
  return run;
}

/**
 * Write both maps out as id lists. Never throws: the game write it accompanies has
 * already landed, and losing the marker costs only cross-restart protection, so it must
 * not fail the save the user just made.
 */
async function persistPending(): Promise<void> {
  try {
    await StorageService.savePendingMutations({
      uid: markerUid,
      saves: Array.from(pendingSaves.keys()),
      deletes: Array.from(pendingDeletes.keys()),
      sharedDeletes: Array.from(pendingSharedDeletes),
    });
  } catch (err) {
    console.warn('SyncService: failed to persist pending-mutation markers', err);
  }
}

/**
 * Fold the durable markers back into the in-memory maps. Call inside the storage lock:
 * run unserialised it can interleave with a release below and resurrect a marker that
 * was just cleared, which would protect that game forever.
 */
async function hydratePending(uid: string): Promise<void> {
  const stored = await StorageService.loadPendingMutations();
  if (stored.uid !== uid) {
    // Another account's markers (or a pre-stamp file). Never push these — drop them.
    if (stored.saves.length > 0 || stored.deletes.length > 0 || stored.sharedDeletes.length > 0) {
      console.warn('SyncService: discarding pending-mutation markers owned by another user');
    }
    markerUid = uid;
    hydratedForUid = uid;
    await persistPending();
    return;
  }
  markerUid = uid;
  hydratedForUid = uid;
  for (const id of stored.saves) {
    if (pendingSaves.has(id)) continue;
    pendingSaves.set(id, 1);
    outboxIds.add(id);
  }
  for (const id of stored.deletes) {
    if (pendingDeletes.has(id)) continue;
    pendingDeletes.set(id, 1);
    outboxIds.add(id);
  }
  for (const shareId of stored.sharedDeletes) {
    if (pendingSharedDeletes.has(shareId)) continue;
    pendingSharedDeletes.add(shareId);
    outboxShareIds.add(shareId);
  }
}

// Ref-count invariant: each rejected send still holds exactly the one reference it took.
// Re-queuing does not add one, and the retry's ack releases exactly one. A later live
// write for the same id holds its own reference and releases its own. Totals always
// balance, so no ack can clear protection while another send is still outstanding.
// flushOutbox sends the CURRENT local copy, so a retry never pushes stale content.
//
// The marker is never touched here: not in memory, not on disk. Clearing it (bug-384's
// originally logged fix) would let the next merge replace the unconfirmed edit with the
// older remote AND drop the durable marker that drives the next-launch re-send.
//
// A game send is only re-queued while its kind's map still holds the id. A save that a
// later delete superseded (or the reverse) lost its reference to that supersede; the
// superseding write owns the id now and carries its own send, so re-queuing the
// rejected one would add a second ack against a single reference.
//
// Generations make a late settle of a SUPERSEDED send harmless. Each actual supersede
// (save replacing delete or the reverse) bumps the id's generation; a send captures the
// generation before its Firestore call and its ack or reject only acts if it still matches.
// Otherwise a delayed ack would release, or a delayed reject re-queue, the NEWER write's
// reference (bug-439).
//
// Generations are drawn from one module-level counter that is never reset, and an id with
// no entry reports `epochBase` (raised by every clearPendingMutations). So a generation
// issued after a sign-out is larger than every one captured before it: a stale ack or
// reject from the previous session can never match the same user's new send (the old
// per-id counters restarted at 0 and could collide).
const generations = new Map<string, number>();
let genSeq = 0;
let epochBase = 0;

function bumpGeneration(id: string): void {
  generations.set(id, ++genSeq);
}

function currentGeneration(id: string): number {
  return generations.get(id) ?? epochBase;
}

function requeue(
  uid: string,
  kind: 'save' | 'delete' | 'share',
  id: string,
  err: unknown,
  gen?: number,
): void {
  if (kind !== 'share' && gen !== undefined && gen !== currentGeneration(id)) return;
  const offline = isFirestoreOfflineError(err);
  // A refused share delete is dropped, not retried, and logs only its own warning (below).
  const refusedShare =
    kind === 'share' &&
    pendingSharedDeletes.has(id) &&
    (err as { code?: unknown } | null)?.code === 'permission-denied';
  if (!refusedShare) {
    if (offline) console.debug(`SyncService: Firestore ${kind} deferred — device offline`);
    else console.warn(`SyncService: Firestore ${kind} failed, will retry`, err);
  }

  if (kind === 'share') {
    // Same ownership gate as the game kinds: a share delete that rejects after a user
    // switch (clearPendingMutations) belongs to the previous account and must not be
    // re-sent as the next one.
    if (!pendingSharedDeletes.has(id)) return;
    // The rules allow a share delete only when the doc exists and is the caller's, so the
    // only refusals are "already gone" and "not yours"; a retry fixes neither. Release it.
    if ((err as { code?: unknown } | null)?.code === 'permission-denied') {
      console.warn('SyncService: share delete refused (permission-denied), dropping it');
      void releaseSharedDelete(id);
      return;
    }
    outboxShareIds.add(id);
  } else {
    const map = kind === 'save' ? pendingSaves : pendingDeletes;
    if (!map.has(id)) return;
    if (outboxIds.has(id) && (map.get(id) ?? 0) > 1) {
      // A retry is already queued for this id and will send the CURRENT local copy,
      // which includes this write. outboxIds is a Set, so N rejects fold into one send
      // and one ack; release this reject's reference now or N-1 of them never release.
      // Only when another reference remains (count > 1): a queued entry whose own
      // reference a supersede already dropped holds nothing, and releasing here would
      // drop the only reference left and the retry would send nothing.
      void releasePending(map, id);
    } else {
      outboxIds.add(id);
    }
  }

  // Offline sends wait for the reconnect re-sync (GameContext → loadGames → flushOutbox)
  // rather than polling a connection that is known to be down.
  if (!offline) scheduleRetry(uid);
}

function scheduleRetry(uid: string): void {
  if (retryTimer) return;   // keep the earliest pending retry
  const delay = RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)];
  retryTimer = setTimeout(() => {
    retryTimer = null;
    // A fire on an outbox a reconnect re-sync already drained is not a failed attempt.
    if (outboxIds.size + outboxShareIds.size > 0) retryAttempt++;
    // A user switch clears the timer, but never push one account's writes into another.
    if (markerUid !== uid) return;
    flushOutbox(uid).catch(err => console.warn('SyncService: outbox retry failed', err));
  }, delay);
}

/** An outbox send landed: the next failure starts the backoff from the first delay. */
function resetBackoff(): void {
  retryAttempt = 0;
}

/** Release one reference and update the durable store, serialised against hydration. */
function releasePending(map: Map<string, number>, id: string): Promise<void> {
  return withStorageLock(async () => {
    unmarkPending(map, id);
    await persistPending();
  });
}

/**
 * An upload was acknowledged: stamp the fresh stored copy `serverKnown` (local-only; it is
 * how a game the server never had is told apart from one it had and lost), then release
 * one reference exactly as releasePending does. One locked op, so the stored-copy update
 * and the marker release cannot interleave with a merge. No-op write when the game is
 * gone or already server-known (syncedAt or serverKnown). A listsRepaired game is never
 * stamped: saveGameToFirestore resolves without writing it, so its "ack" is not one.
 * A failed stamp never strands the marker: it is released anyway.
 */
function confirmSave(uid: string, id: string): Promise<void> {
  return withStorageLock(async () => {
    try {
      const current = await StorageService.loadGamesForWrite(uid);
      const game = current.find(g => g.id === id);
      if (game && !game.listsRepaired && !isServerKnown(game)) {
        await StorageService.saveGames(
          current.map(deserializeSyncedAt).map(g => (g.id === id ? { ...g, serverKnown: true as const } : g)),
        );
      }
    } catch (err) {
      console.warn('SyncService: failed to mark game serverKnown', err);
    }
    unmarkPending(pendingSaves, id);
    await persistPending();
  });
}

/**
 * Clear one share-delete marker, serialised against hydration exactly as above.
 * Not releasePending(): that one does ref-count arithmetic, and this half has no
 * ref count — one game, one share document, one delete.
 */
function releaseSharedDelete(shareId: string): Promise<void> {
  return withStorageLock(async () => {
    pendingSharedDeletes.delete(shareId);
    await persistPending();
  });
}

/**
 * Re-send every write the last process died holding, and every send rejected in this
 * one (requeue puts it back; the backoff timer and the reconnect re-sync call this).
 * This is what makes the durable
 * markers an OUTBOX rather than just a merge guard: without it, a marker whose write was
 * lost with the process would never be acked, and its game would stay protected against
 * remote updates forever — the permanent lock the clearPendingMutations tests exist to
 * rule out.
 *
 * It also means game writes no longer depend on Firestore keeping its own queue across a
 * restart, which on React Native it does NOT: firebaseService.ts configures
 * memoryLocalCache, so nothing Firestore is holding survives the process.
 *
 * Each queued id is pushed once per queuing — outboxIds is drained up front, so a
 * reconnect-triggered loadGames or a retry timer cannot double-push and ack away live
 * protection. An id only re-enters the set when that push itself is rejected.
 *
 * The share-delete half is gated on its OWN set. Reading only outboxIds here would
 * make this fix die one launch after the failure it exists to fix: the game delete acks
 * on that launch and clears its marker while the share delete hangs again, leaving
 * deletes: [] with sharedDeletes still set — and the next launch would return early and
 * strand the share document for good.
 */
async function flushOutbox(uid: string): Promise<void> {
  if (outboxIds.size === 0 && outboxShareIds.size === 0) return;
  const ids = Array.from(outboxIds);
  outboxIds.clear();
  const shareIds = Array.from(outboxShareIds);
  outboxShareIds.clear();

  // A pending delete supersedes a pending save for the same id, exactly as the supersede
  // lines in saveGame/deleteGame below do.
  const deletes = ids.filter(id => pendingDeletes.has(id));
  const saves = ids.filter(id => pendingSaves.has(id) && !pendingDeletes.has(id));

  for (const id of deletes) {
    const gen = currentGeneration(id);
    deleteGameFromFirestore(uid, id).then(
      () => {
        if (currentGeneration(id) !== gen) return;
        resetBackoff();
        return releasePending(pendingDeletes, id);
      },
      err => requeue(uid, 'delete', id, err, gen),
    );
  }

  for (const shareId of shareIds) {
    deleteSharedGame(shareId).then(
      () => { resetBackoff(); return releaseSharedDelete(shareId); },
      err => requeue(uid, 'share', shareId, err),
    );
  }

  if (saves.length === 0) return;
  // Drain-time generations, taken before the await. A supersede (delete, or delete then
  // save) landing during loadGames bumps the generation, so the loop below skips that id:
  // the snapshot is stale for it, and the newer write owns its marker.
  const gens = new Map(saves.map(id => [id, currentGeneration(id)] as const));
  let stored: Game[];
  try {
    stored = await StorageService.loadGamesForWrite(uid);
  } catch (err) {
    // The ids were drained above. Put them back and schedule the next attempt, or the
    // games keep their markers (shielded from remote updates) but are never pushed
    // again this session.
    for (const id of saves) outboxIds.add(id);
    scheduleRetry(uid);
    throw err;
  }
  const byId = new Map(stored.map(g => [g.id, g]));
  for (const id of saves) {
    if (!(pendingSaves.has(id) && !pendingDeletes.has(id) && currentGeneration(id) === gens.get(id))) continue;
    const game = byId.get(id);
    if (!game) {
      // Marked, but gone locally and not marked deleted either — nothing left to push,
      // so drop the marker rather than protect a game that does not exist.
      await releasePending(pendingSaves, id);
      continue;
    }
    const gen = gens.get(id)!; // id is always in gens: gens is built from saves
    saveGameToFirestore(uid, game).then(
      () => {
        if (currentGeneration(id) !== gen) return;
        resetBackoff();
        return confirmSave(uid, id);
      },
      err => requeue(uid, 'save', id, err, gen),
    );
  }
}

export class SyncService {
  /**
   * Load games from AsyncStorage immediately (offline-first), then kick off a
   * background Firestore fetch if the user is signed in. The background merge
   * result is delivered via `onRemoteUpdate` when available.
   */
  static async loadGames(
    uid: string | null,
    onRemoteUpdate?: (games: Game[]) => void,
    signal?: AbortSignal,
    onRemoteSettled?: () => void,
  ): Promise<Game[]> {
    if (uid && hydratedForUid !== uid) {
      // Restore protection for writes the LAST process died holding, before the
      // background merge below can read the maps. Under the storage lock so it cannot
      // interleave with a release and resurrect a marker that was just cleared.
      //
      // Once per uid, not once per call: a uid CHANGE must re-check the marker owner,
      // but a reconnect re-sync has nothing to restore and should not wait on the lock.
      await withStorageLock(() => hydratePending(uid));
    }

    const local = await StorageService.loadGames(uid ?? undefined);
    const localWithDates = local.map(deserializeSyncedAt);

    if (uid) {
      // Fire background Firestore sync — non-blocking
      (async () => {
        try {
          // Re-send anything hydrated above or rejected earlier this session. Fire-and-
          // forget: the merge must not wait on it, and a marker whose push fails stays
          // marked on purpose.
          flushOutbox(uid).catch(err => console.warn('SyncService: outbox flush failed', err));

          const remote = await fetchGamesFromFirestore(uid, signal);
          if (signal?.aborted) return;
          // Re-read local storage NOW, not the snapshot captured at load time.
          // A user edit made while this fetch was in flight (e.g. deleting a
          // player right after an app reload) has already been written to
          // AsyncStorage; merging the stale load-time snapshot would silently
          // resurrect it. Reading fresh local here folds that edit into the merge.
          const reconciled = await withStorageLock(async () => {
            // Re-check inside the lock: an account switch can land while this waits
            // behind another write, and a stale merge must not reach the next session.
            if (signal?.aborted) return null;
            const currentLocal = (await StorageService.loadGamesForWrite(uid)).map(deserializeSyncedAt);
            const merged = SyncService.mergeGames(currentLocal, remote);
            const next = applyPendingMutations(
              merged,
              currentLocal,
              new Set(pendingSaves.keys()),
              new Set(pendingDeletes.keys()),
            );
            // Device-only games (bug-772): runs only on a successful fetch, in this same
            // locked write. A list stamped for another account is left alone.
            let result = next;
            let owner: string | null = null;
            let ownerOk = true;
            try {
              owner = await StorageService.loadGamesOwner();
              // An abort after the owner read: sign-out already cleared the key, so
              // stamping it now would claim the next session's list for this uid.
              if (signal?.aborted) return null;
              if (owner === null) await StorageService.saveGamesOwner(uid);
            } catch (err) {
              console.warn('SyncService: could not stamp games owner; skipping device-only reconcile', err);
              ownerOk = false;
            }
            const queued: string[] = [];
            if (ownerOk && owner !== null && owner !== uid) {
              console.warn('SyncService: stored games belong to another account; skipping device-only reconcile');
            } else if (ownerOk) {
              const lastOpenedId = await StorageService.loadActiveGameId();
              // No module-state mutation (markers, outbox) for a merge that was aborted
              // while it waited: clearPendingMutations has already run for the old uid.
              if (signal?.aborted) return null;
              // Only an unfinished open game is protected: the stored id is "last opened",
              // completed games included, and a completed game deleted elsewhere must go.
              const activeGameId =
                lastOpenedId !== null && next.some(g => g.id === lastOpenedId && g.status !== 'completed')
                  ? lastOpenedId
                  : null;
              // The drop trusts remote being a server snapshot (waitForServerSnapshot) that
              // includes every write acknowledged before it resolved.
              const decision = reconcileDeviceOnly(
                next,
                new Set(remote.map(g => g.id)),
                { activeGameId, pendingIds: new Set([...pendingSaves.keys(), ...pendingDeletes.keys()]) },
              );
              result = decision.games;
              if (decision.dropped.length > 0) {
                console.info(`SyncService: dropped ${decision.dropped.length} local game(s) the server no longer has`);
              }
              if (decision.upload.length > 0) {
                markerUid = uid;
                for (const id of decision.upload) {
                  markPending(pendingSaves, id);
                  outboxIds.add(id);
                  queued.push(id);
                }
                await persistPending();
              }
            }
            // Last check, no await between it and the write: the abort can land during
            // the read above, after sign-out has already cleared the shared key.
            if (signal?.aborted) return null;
            await StorageService.saveGames(result);
            return { games: result, queued };
          });
          if (signal?.aborted || !reconciled) return;
          // After the lock is released: flushOutbox takes the lock itself.
          if (reconciled.queued.length > 0) {
            flushOutbox(uid).catch(err => console.warn('SyncService: outbox flush failed', err));
          }
          onRemoteUpdate?.(reconciled.games);
        } catch (err) {
          if (signal?.aborted) return;
          // Offline errors are expected — the app is offline-first and the user
          // sees the offline strip in the tab header, so downgrade to a silent debug log.
          if (isFirestoreOfflineError(err)) {
            console.debug('SyncService: skipping background sync — device offline');
            return;
          }
          console.warn('SyncService: background Firestore sync failed', err);
        } finally {
          // The merge is over by any route (success, offline, other error). Not for an
          // aborted load: its uid is no longer the one the caller is waiting on.
          if (!signal?.aborted) onRemoteSettled?.();
        }
      })();
    }

    return localWithDates;
  }

  /**
   * Persist a game locally (AsyncStorage) and asynchronously write it to
   * Firestore if the user is signed in.
   */
  static async saveGame(uid: string | null, game: Game): Promise<void> {
    // Captured synchronously after the supersede below, BEFORE any await: a later
    // supersede during the storage lock must not move this send onto a newer generation.
    let gen = 0;
    if (uid) {
      markerUid = uid;
      markPending(pendingSaves, game.id);
      // A save fully supersedes any pending delete for this id. When it does, this save
      // carries its own send: a queued retry of the superseded delete would otherwise be
      // re-classified as a save by flushOutbox, and its ack would release this save's
      // only reference while it is still in flight. Only on a supersede — a queued
      // retry of an earlier SAVE still holds its own reference and must stay queued.
      if (pendingDeletes.delete(game.id)) {
        outboxIds.delete(game.id);
        bumpGeneration(game.id);
      }
      gen = currentGeneration(game.id);
    }

    // What this save actually writes; see the stored-currency rule in the lock below.
    let toWrite = game;

    // Read current local state, patch the target game, write back
    try {
      await withStorageLock(async () => {
        const current = await StorageService.loadGamesForWrite(uid ?? undefined);
        const withDates = current.map(deserializeSyncedAt);
        const stored = withDates.find(g => g.id === game.id);
        // A caller's copy can predate a currency stamp that landed while this save waited
        // for the lock (stampCurrencyForChange). The stored stamp wins; an unstamped or
        // empty stored value never overrides the caller's. Storage and Firestore get the
        // same row.
        // Because the stored non-empty currency wins, saveGame cannot change a stamped
        // game's currency on purpose: a future per-game currency editor needs its own
        // write path. The caller's React state may briefly keep its stale currency after
        // this override, until the next load (storage and Firestore are correct).
        if (stored && stored.currency) toWrite = { ...game, currency: stored.currency };
        const updated = stored
          ? withDates.map(g => (g.id === game.id ? toWrite : g))
          : [...withDates, toWrite];
        await StorageService.saveGames(updated);
        // AFTER the game write, so a failed write never leaves a durable marker for
        // content that was never stored.
        if (uid) await persistPending();
      });
    } catch (err) {
      // Local write failed — release the protection we optimistically added so this
      // id can't be stranded as permanently protected against future remote updates.
      if (uid) unmarkPending(pendingSaves, game.id);
      throw err;
    }

    // Fire-and-forget Firestore write
    if (uid) {
      saveGameToFirestore(uid, toWrite)
        .then(
          () => (currentGeneration(game.id) === gen ? confirmSave(uid, game.id) : undefined),
          err => requeue(uid, 'save', game.id, err, gen),
        );
    }
  }

  /**
   * Apply an account currency change to every STORED game, as one locked operation,
   * and return the changed games. The rule is GameService.currencyAfterChange: active
   * games take `newCurrency` (stamped or not); other unstamped games get
   * `oldCurrency` so their amounts keep their meaning; stamped ones are untouched.
   * Called before the account currency itself changes.
   *
   * One read-modify-write under the storage lock, not a saveGame per game: it reads
   * FRESH local storage, so a background merge or an edit that landed after any
   * in-memory snapshot is kept and only gains `currency`, and the single write makes
   * the local half all-or-nothing. The pending markers go on inside the same lock,
   * before it is released, so a merge queued behind it sees every stamped id as an
   * unconfirmed save and keeps the local copy. The Firestore sends then follow
   * saveGame's exact ack / requeue shape (fire-and-forget, outbox on rejection).
   *
   * A game with a queued delete is skipped. deleteGame marks before it takes the
   * lock, so its row can still be in storage here; stamping it would supersede the
   * delete and re-create the game in Firestore.
   */
  static async stampCurrencyForChange(
    uid: string | null,
    oldCurrency: string,
    newCurrency: string,
  ): Promise<Game[]> {
    return SyncService.writeGamesLocked(uid, current =>
      GameService.currencyChangeStamps(current, oldCurrency, newCurrency),
    );
  }

  /**
   * Set `savedPlayerId` on the requested entries of completed games, as one locked
   * write through the same pending-marker + per-game push path as the currency stamp.
   * Every ref is re-checked against the FRESH stored game with isLinkableEntry, so an
   * entry that stopped being linkable (game deleted, reopened, linked elsewhere) is
   * silently dropped. Returns the previous value of every entry actually changed, for
   * undo, plus the games as written.
   */
  static async linkEntries(
    uid: string | null,
    savedPlayerId: string,
    refs: EntryRef[],
    livingIds: ReadonlySet<string> | null,
  ): Promise<LinkReceipt> {
    const changed: LinkReceipt['changed'] = [];
    const wanted = new Map<string, Set<string>>();
    for (const r of refs) {
      const set = wanted.get(r.gameId) ?? new Set<string>();
      set.add(r.playerId);
      wanted.set(r.gameId, set);
    }
    const games = await SyncService.writeGamesLocked(uid, current => {
      changed.length = 0; // pick runs once, but keep the receipt tied to this pass
      const out: Game[] = [];
      for (const g of current) {
        const ids = wanted.get(g.id);
        if (!ids) continue;
        let touched = false;
        const players = g.players.map(p => {
          if (!ids.has(p.id) || !isLinkableEntry(g, p, livingIds)) return p;
          changed.push({ ref: { gameId: g.id, playerId: p.id }, previous: p.savedPlayerId });
          touched = true;
          return { ...p, savedPlayerId };
        });
        if (touched) out.push({ ...g, players });
      }
      return out;
    });
    // writeGamesLocked drops games with a queued delete; keep only entries that were written.
    const written = new Set(games.map(g => g.id));
    return { savedPlayerId, changed: changed.filter(c => written.has(c.ref.gameId)), games };
  }

  /**
   * Restore the entries a link changed to their previous value (key removed for
   * `undefined`). Only an entry that still carries the linked id is touched, so an
   * edit made since the link is never reverted. Returns the games written.
   */
  static async undoLink(uid: string | null, receipt: LinkReceipt): Promise<Game[]> {
    const previousByGame = new Map<string, Map<string, string | undefined>>();
    for (const c of receipt.changed) {
      const m = previousByGame.get(c.ref.gameId) ?? new Map<string, string | undefined>();
      m.set(c.ref.playerId, c.previous);
      previousByGame.set(c.ref.gameId, m);
    }
    return SyncService.writeGamesLocked(uid, current => {
      const out: Game[] = [];
      for (const g of current) {
        const prev = previousByGame.get(g.id);
        if (!prev) continue;
        let touched = false;
        const players = g.players.map(p => {
          if (!prev.has(p.id) || p.savedPlayerId !== receipt.savedPlayerId) return p;
          touched = true;
          const previous = prev.get(p.id);
          if (previous === undefined) {
            const { savedPlayerId: _removed, ...rest } = p;
            return rest as Player;
          }
          return { ...p, savedPlayerId: previous };
        });
        if (touched) out.push({ ...g, players });
      }
      return out;
    });
  }

  /**
   * One read-modify-write over FRESH storage under the storage lock: `pick` returns
   * the changed games (queued deletes are dropped here), they are marked pending
   * before the lock is released, saved in one write, then pushed one by one with
   * saveGame's exact ack / requeue shape. See stampCurrencyForChange for the why.
   */
  private static async writeGamesLocked(
    uid: string | null,
    pick: (current: Game[]) => Game[],
  ): Promise<Game[]> {
    const marked: string[] = [];
    const gens = new Map<string, number>();
    let stamped: Game[];
    try {
      stamped = await withStorageLock(async () => {
        const current = (await StorageService.loadGamesForWrite(uid ?? undefined)).map(deserializeSyncedAt);
        const toStamp = pick(current).filter(g => !pendingDeletes.has(g.id));
        if (toStamp.length === 0) return [];
        if (uid) {
          markerUid = uid;
          for (const g of toStamp) {
            markPending(pendingSaves, g.id);
            marked.push(g.id);
            gens.set(g.id, currentGeneration(g.id));
          }
        }
        const byId = new Map(toStamp.map(g => [g.id, g]));
        await StorageService.saveGames(current.map(g => byId.get(g.id) ?? g));
        // AFTER the game write, as in saveGame: a failed write leaves no durable marker.
        if (uid) await persistPending();
        return toStamp;
      });
    } catch (err) {
      // The local write failed — release every reference taken above (see saveGame).
      for (const id of marked) unmarkPending(pendingSaves, id);
      throw err;
    }

    if (uid) {
      for (const game of stamped) {
        const gen = gens.get(game.id)!;
        saveGameToFirestore(uid, game).then(
          () => (currentGeneration(game.id) === gen ? confirmSave(uid, game.id) : undefined),
          err => requeue(uid, 'save', game.id, err, gen),
        );
      }
    }
    return stamped;
  }

  /**
   * Remove a game locally and asynchronously delete it from Firestore.
   *
   * When the game was shared, its /sharedGames document is deleted too — the
   * link dies with the game, because there is no separate "Stop sharing"
   * control. This is only SKIPPED when signed out (`if (uid && shareId)`
   * below): with no Firestore identity the owner-only delete rule could not
   * pass anyway.
   *
   * Offline it is not skipped, but it does not land either. firebaseService
   * configures memoryLocalCache, so there is NO persisted mutation queue to
   * enter: an offline deleteDoc neither resolves nor rejects, it hangs for
   * exactly as long as the JS context lives, and iOS reclaiming a suspended
   * app ends that with no force-quit. Which is why the shareId goes into
   * pendingSharedDeletes and onto disk BEFORE the call below — the marker, not
   * the promise, is what survives to be re-sent by flushOutbox on the next
   * launch. The isFirestoreOfflineError branch in the catch below is kept for
   * symmetry with the neighbouring deleteGameFromFirestore block, but it is
   * near-dead in practice for the same reason: a call that hangs rarely gets
   * the chance to reject.
   *
   * Residual leak, deliberately not covered: offline-THEN-sign-out. GameContext
   * calls StorageService.clearAll() on a user switch, which drops the marker
   * file — it has to, because these markers drive a PUSH and must never follow
   * a user into the next account. A share delete still pending at sign-out is
   * therefore lost. firestore.rules bounds the damage: `allow get` fails once
   * expiresAt passes, so the link goes dark within 30 days of the last publish
   * whether or not the TTL sweeper ever removes the document.
   */
  static async deleteGame(uid: string | null, gameId: string, shareId?: string): Promise<void> {
    // Captured synchronously after the supersede below, before any await (see saveGame).
    let gen = 0;
    if (uid) {
      markerUid = uid;
      markPending(pendingDeletes, gameId);
      // A delete fully supersedes any pending save for this id. When it does, this delete
      // carries its own send, so a queued retry of the superseded save must not fire a
      // second delete alongside it. Only on a supersede, as in saveGame.
      if (pendingSaves.delete(gameId)) {
        outboxIds.delete(gameId);
        bumpGeneration(gameId);
      }
      gen = currentGeneration(gameId);
      // Marked BEFORE the local write so the persistPending() inside the lock below
      // carries it to disk in the same pass as the game marker.
      if (shareId) pendingSharedDeletes.add(shareId);
    }

    try {
      await withStorageLock(async () => {
        const current = await StorageService.loadGamesForWrite(uid ?? undefined);
        const updated = current.filter(g => g.id !== gameId);
        await StorageService.saveGames(updated);
        if (uid) await persistPending();
      });
    } catch (err) {
      // The local delete never happened, so leave no durable marker for it.
      if (uid) {
        unmarkPending(pendingDeletes, gameId);
        if (shareId) pendingSharedDeletes.delete(shareId);
      }
      throw err;
    }

    if (uid) {
      deleteGameFromFirestore(uid, gameId)
        .then(
          () => (currentGeneration(gameId) === gen ? releasePending(pendingDeletes, gameId) : undefined),
          err => requeue(uid, 'delete', gameId, err, gen),
        );
    }

    if (uid && shareId) {
      // Tracked in pendingSharedDeletes, not pendingDeletes: that map guards the
      // local-vs-remote merge for /users/{uid}/games documents and is ref-counted,
      // and no merge path ever reads /sharedGames. The share marker needs neither —
      // what it needs is to reach the outbox.
      deleteSharedGame(shareId)
        .then(
          () => releaseSharedDelete(shareId),
          err => requeue(uid, 'share', shareId, err),
        );
    }
  }

  static unsavedGameCount(games: Game[]): number {
    // Games a sign-out (StorageService.clearAll) would lose: those whose latest save or
    // delete the server has not acknowledged, plus local games the server has never had
    // (no marker, so only the games list reveals them). Share deletes are not counted:
    // losing one costs nothing the user sees (see deleteGame's residual-leak note).
    const ids = new Set([...pendingSaves.keys(), ...pendingDeletes.keys()]);
    for (const g of games) {
      if (!isServerKnown(g)) ids.add(g.id);
    }
    return ids.size;
  }

  /**
   * unsavedGameCount over the STORED games. The upload ack stamps `serverKnown` only in
   * storage, so React state can still hold the pre-ack copy and over-count. Markers are
   * module-level and synchronous, so stored games + markers is exact. On a read error
   * the in-memory count is returned (never lower than reality).
   */
  static async loadUnsavedGameCount(fallbackGames: Game[]): Promise<number> {
    try {
      return SyncService.unsavedGameCount(await StorageService.loadGamesForWrite());
    } catch (err) {
      console.warn('SyncService: could not read stored games for the unsaved count', err);
      return SyncService.unsavedGameCount(fallbackGames);
    }
  }

  /**
   * Drop the IN-MEMORY pending-mutation tracking. Call on user switch / sign-out so
   * stale gameIds can't protect or exclude a same-id game belonging to the next user.
   *
   * The durable half is cleared by StorageService.clearAll(), which GameContext calls on
   * the same path. Splitting them is deliberate, not an oversight: clearing memory ALONE
   * is exactly what process death looks like, and that case must KEEP its markers — it
   * is the case this whole mechanism exists for.
   */
  static clearPendingMutations(): void {
    pendingSaves.clear();
    pendingDeletes.clear();
    pendingSharedDeletes.clear();
    outboxIds.clear();
    outboxShareIds.clear();
    generations.clear();
    epochBase = ++genSeq;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    retryAttempt = 0;
    markerUid = null;
    hydratedForUid = null;
  }

  /**
   * Merge local and remote game arrays using last-write-wins by syncedAt.
   * Falls back to createdAt for games that have never been synced.
   * Games present in only one source are included unconditionally.
   */
  private static mergeGames(local: Game[], remote: Game[]): Game[] {
    const merged = new Map<string, Game>();

    for (const game of local) {
      merged.set(game.id, game);
    }

    // A repaired copy the server has no copy of has nothing to overwrite: clear the mark
    // so it syncs again instead of staying on this device for good (ultra review 3.2).
    // `remote` is the full server list (fetchGamesFromFirestore waits for a server
    // snapshot).
    const remoteIds = new Set(remote.map(g => g.id));
    for (const game of local) {
      if (game.listsRepaired && !remoteIds.has(game.id)) {
        const { listsRepaired: _cleared, ...rest } = game;
        merged.set(game.id, rest);
      }
    }

    for (const remoteGame of remote) {
      const localGame = merged.get(remoteGame.id);
      if (!localGame) {
        // Only in Firestore — add it
        merged.set(remoteGame.id, remoteGame);
      } else {
        // In both — keep the newer version
        const localTime = localGame.syncedAt ?? localGame.createdAt;
        const remoteTime = remoteGame.syncedAt ?? remoteGame.createdAt;
        // A local copy repaired from damaged storage (lists read as []) is never the
        // better copy: any remote one replaces it (ultra review 3.2).
        if (localGame.listsRepaired || remoteTime > localTime) {
          merged.set(remoteGame.id, remoteGame);
        } else {
          // Local wins, but it may be a copy that the old loadGames whitelist
          // stripped. Fill only the fields it is missing from remote.
          merged.set(remoteGame.id, unionRecoverablePlayerFields(localGame, remoteGame));
        }
      }
    }

    return Array.from(merged.values());
  }
}

/**
 * StorageService doesn't know about syncedAt, so after loading from
 * AsyncStorage the field comes back as an ISO string. Convert it to a Date.
 */
function deserializeSyncedAt(game: Game & { syncedAt?: any }): Game {
  if (game.syncedAt && typeof game.syncedAt === 'string') {
    return { ...game, syncedAt: new Date(game.syncedAt) };
  }
  return game;
}

/**
 * Fill in player fields that the local copy is missing but remote still has.
 *
 * Recovery for ONE defect: the old whitelist bug in StorageService.loadGames(),
 * which dropped preferredPayment and savedPlayerId on every read. It strands an
 * intact copy on remote while local `syncedAt` ties it — and mergeGames' strict
 * `>` hands every tie to local, so without this union the intact remote copy
 * would stay unreachable. That loss only ever reached AsyncStorage on the launch
 * path (the background merge writes locally, never to Firestore), so remote
 * frequently still holds the handle.
 *
 * This does NOT recover a shipped 2.0.2 client's writes, and structurally cannot:
 * it only ever fills local from remote, and that scenario makes REMOTE the
 * impoverished side. What actually happens there, stated so no future reader
 * expects a rescue that isn't here:
 *   - 2.0.2 reads game documents through a deserializer whose player whitelist has
 *     no methods/defaultMethod (its firebaseService keeps only preferredPayment +
 *     savedPlayerId), so its in-memory copy carries just the derived
 *     preferredPayment. Editing that game writes the stripped copy back with a
 *     fresh serverTimestamp — a strictly NEWER syncedAt.
 *   - mergeGames therefore takes that remote copy wholesale (last-write-wins) and
 *     never reaches this function at all.
 *   - The DEFAULT method still survives, via the derived preferredPayment: this
 *     app dual-writes it on the way out, 2.0.2 preserves it verbatim, and
 *     deserializeFirestoreGame runs withSynthesizedMethods on the way back in,
 *     rebuilding a one-key methods map from it. The non-default methods 2.0.2
 *     could not carry are lost.
 *   - That loss is the accepted cost spec §4 already states for the saved pool,
 *     applied to the game document: a payment set is replaced as a unit by the
 *     newer write, never unioned per key.
 *   - A PASSIVE 2.0.2 device — one that loads and merges but never edits — never
 *     causes it. Its background merge writes only to AsyncStorage; verified at
 *     14846e6:frontend/services/syncService.ts, whose loadGames sync block ends in
 *     StorageService.saveGames with no Firestore write.
 *
 * One consequence of withSynthesizedMethods running on every remote read: a remote
 * player that carries any payment at all reaches this function with a methods map
 * already built, never as a bare preferredPayment. That is why nothing below reads
 * preferredPayment — there is no legacy-only shape left to read.
 *
 * Only fills fields local LACKS, so a live local value is never overwritten.
 *
 * methods and defaultMethod are adopted as a PAIR, not independently: if local
 * has a methods map at all, its defaultMethod is kept as-is (even when
 * undefined) rather than paired with remote's default. Otherwise a local player
 * carrying methods but no defaultMethod, merged against a remote copy carrying
 * both, could end up with local's map and remote's default — a pairing that
 * existed on neither device. Only when local lacks methods entirely does the
 * pair come from remote together.
 *
 * The name guard is load-bearing: the one place that deliberately drops these
 * fields is the rename re-resolve in active.tsx, which unbinds a player whose
 * new name matches 0 or 2+ saved entries — and it always changes the name. If
 * that rename was made offline, remote still holds the PREVIOUS person's handle,
 * and adopting it would attach the wrong payee to the renamed player. Matching
 * on name as well as id keeps recovery away from every deliberate unbind.
 *
 * Returns the input unchanged when nothing is recoverable, so the merge does not
 * churn object identity for callers memoising on it.
 */
export function unionRecoverablePlayerFields(local: Game, remote: Game): Game {
  const remoteById = new Map(remote.players.map(p => [p.id, p]));
  let changed = false;

  const players = local.players.map(lp => {
    const rp = remoteById.get(lp.id);
    if (!rp || rp.name !== lp.name) return lp;

    const savedPlayerId = lp.savedPlayerId ?? rp.savedPlayerId;
    // methods and defaultMethod are adopted together, from whichever side supplied
    // methods — see the doc comment above for why they can't be resolved independently.
    // preferredPayment is not recovered here: it is derived from methods/defaultMethod at
    // the serialize boundary (paymentMethods.ts), never carried on Player in memory.
    const methods = lp.methods ?? rp.methods;
    const defaultMethod = lp.methods ? lp.defaultMethod : rp.defaultMethod;
    if (savedPlayerId === lp.savedPlayerId && methods === lp.methods && defaultMethod === lp.defaultMethod) {
      return lp;
    }

    changed = true;
    return {
      ...lp,
      ...(savedPlayerId ? { savedPlayerId } : {}),
      ...(methods ? { methods, defaultMethod } : {}),
    };
  });

  return changed ? { ...local, players } : local;
}

/**
 * Reconcile a merge result against unconfirmed local mutations.
 *
 * A game with a pending local write keeps its fresh-local version regardless
 * of syncedAt (the in-flight remote is definitionally stale for it); a game
 * with a pending local delete is removed even if the merge re-added it from
 * remote. Pure — no I/O, no module state — so it is unit-testable in isolation.
 */
export function applyPendingMutations(
  merged: Game[],
  freshLocal: Game[],
  saves: Set<string>,
  deletes: Set<string>,
): Game[] {
  const localById = new Map(freshLocal.map(game => [game.id, game]));

  let result = merged.map(game =>
    saves.has(game.id) && localById.has(game.id) ? localById.get(game.id)! : game,
  );

  for (const id of saves) {
    if (localById.has(id) && !result.some(game => game.id === id)) {
      result.push(localById.get(id)!);
    }
  }

  return result.filter(game => !deletes.has(game.id));
}

export interface DeviceOnlyResult {
  games: Game[];
  upload: string[];
  dropped: string[];
}

/**
 * Decide the fate of local games that Firestore does not list (bug-772).
 *
 * A game the server has had (syncedAt or serverKnown) and no longer lists was
 * deleted elsewhere: drop it. A game the server never had was never uploaded:
 * keep it and upload it. The active game is always kept and, if server-known,
 * re-uploaded as new (its server flags are stripped). Games in remoteIds or
 * pendingIds pass through untouched. Pure.
 */
export function reconcileDeviceOnly(
  games: Game[],
  remoteIds: Set<string>,
  opts: { activeGameId: string | null; pendingIds: Set<string> },
): DeviceOnlyResult {
  const kept: Game[] = [];
  const upload: string[] = [];
  const dropped: string[] = [];

  for (const game of games) {
    if (remoteIds.has(game.id) || opts.pendingIds.has(game.id)) {
      kept.push(game);
    } else if (game.id === opts.activeGameId) {
      if (isServerKnown(game)) {
        const { syncedAt: _syncedAt, serverKnown: _serverKnown, ...rest } = game;
        kept.push(rest as Game);
      } else {
        kept.push(game);
      }
      upload.push(game.id);
    } else if (isServerKnown(game)) {
      dropped.push(game.id);
    } else {
      kept.push(game);
      upload.push(game.id);
    }
  }

  return { games: kept, upload, dropped };
}
