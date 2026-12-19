import AsyncStorage from '@react-native-async-storage/async-storage';

// Stub the Firestore layer so background fetches / fire-and-forget writes never
// touch a real Firebase instance. Each test drives the fetch resolution itself.
jest.mock('@/services/firebaseService', () => ({
  saveGameToFirestore: jest.fn(() => Promise.resolve()),
  deleteGameFromFirestore: jest.fn(() => Promise.resolve()),
  fetchGamesFromFirestore: jest.fn(() => Promise.resolve([])),
  isFirestoreOfflineError: jest.fn(() => false),
}));

// syncService now imports deleteSharedGame. Mock the module so the test never
// reaches firebase/firestore — @/services/firebaseService is already stubbed
// above, so sharedGameService's `db` import would be undefined at runtime.
jest.mock('@/services/sharedGameService', () => ({
  deleteSharedGame: jest.fn(() => Promise.resolve()),
}));

import { Game } from '@/types/game';
import {
  SyncService,
  applyPendingMutations,
  withStorageLock,
  unionRecoverablePlayerFields,
  isServerKnown,
  reconcileDeviceOnly,
} from '@/services/syncService';
import { StorageService } from '@/services/storageService';
import {
  fetchGamesFromFirestore,
  saveGameToFirestore,
  deleteGameFromFirestore,
  isFirestoreOfflineError,
} from '@/services/firebaseService';
import { deleteSharedGame } from '@/services/sharedGameService';
import { withSynthesizedMethods } from '@/utils/paymentMethods';

const UID = 'user1';

// Flush pending microtasks + the AsyncStorage macrotasks the background sync awaits.
const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise(res => setTimeout(res, 0));
  }
};

function makeGame(players: { id: string; name: string }[]): Game {
  return {
    id: 'game1',
    name: 'Friday Night',
    date: new Date('2026-07-01T00:00:00Z'),
    status: 'active',
    players: players.map(p => ({ id: p.id, name: p.name })),
    transactions: [],
    createdAt: new Date('2026-07-01T00:00:00Z'),
    syncedAt: new Date('2026-07-01T00:00:00Z'),
  } as Game;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  SyncService.clearPendingMutations();   // AsyncStorage.clear() above drops the durable half
  (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([]);
  (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);
  (deleteGameFromFirestore as jest.Mock).mockResolvedValue(undefined);
  (deleteSharedGame as jest.Mock).mockResolvedValue(undefined);
});

describe('background-sync race: a local edit during the sync window survives (the bug)', () => {
  it('does not resurrect a player deleted after loadGames but before the background merge resolves', async () => {
    // Seed local storage with a game containing players A and X, already in sync.
    const gameWithX = makeGame([{ id: 'A', name: 'Alice' }, { id: 'X', name: 'Xavier' }]);
    await StorageService.saveGames([gameWithX]);

    // Hold the background Firestore fetch open so we can interleave a local delete
    // before it resolves — exactly the post-reload window the bug lives in.
    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(
      new Promise<Game[]>(res => { resolveFetch = res; }),
    );

    const delivered: Game[][] = [];
    const local = await SyncService.loadGames(UID, merged => { delivered.push(merged); });

    // loadGames returns the pre-delete local snapshot immediately.
    expect(local[0].players.map(p => p.id)).toEqual(['A', 'X']);

    // User swipe-deletes player X (same path GameContext.updateGame takes).
    const afterDelete: Game = { ...gameWithX, players: gameWithX.players.filter(p => p.id !== 'X') };
    await SyncService.saveGame(UID, afterDelete);

    // NOW the in-flight background fetch resolves, returning the stale pre-delete
    // remote (still has X). It must not clobber the just-persisted deletion.
    resolveFetch([gameWithX]);
    await flush();

    // Storage must still reflect the deletion.
    const stored = await StorageService.loadGames();
    expect(stored[0].players.map(p => p.id)).not.toContain('X');
    expect(stored[0].players.map(p => p.id)).toEqual(['A']);

    // The UI update delivered via onRemoteUpdate must not bring X back either.
    const lastDelivered = delivered[delivered.length - 1];
    expect(lastDelivered).toBeDefined();
    expect(lastDelivered[0].players.map(p => p.id)).not.toContain('X');
  });
});

describe('an aborted load does not write the merge to storage', () => {
  it('skips saveGames when the abort lands while the merge waits for the storage lock', async () => {
    await StorageService.saveGames([makeGame([{ id: 'A', name: 'Alice' }])]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([
      makeGame([{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]),
    ]);
    const controller = new AbortController();
    const onRemoteUpdate = jest.fn();

    // Warm-up load: uid hydration runs once, under the lock, so do it before holding it.
    await SyncService.loadGames(UID);
    await flush();

    // Hold the lock so the merge's locked block queues behind it.
    let release!: () => void;
    const held = withStorageLock(() => new Promise<void>(res => { release = res; }));

    await SyncService.loadGames(UID, onRemoteUpdate, controller.signal);
    await flush(); // the fetch has resolved; the merge is queued on the lock
    const saveSpy = jest.spyOn(StorageService, 'saveGames');

    controller.abort(); // account switch while the merge waits
    release();
    await held;
    await flush();

    expect(saveSpy).not.toHaveBeenCalled();
    expect(onRemoteUpdate).not.toHaveBeenCalled();
    saveSpy.mockRestore();
  });
});

describe('an abort during the locked read does not save the merge', () => {
  it('skips saveGames when the abort lands while the in-lock loadGames is pending', async () => {
    await StorageService.saveGames([makeGame([{ id: 'A', name: 'Alice' }])]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([
      makeGame([{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]),
    ]);
    const controller = new AbortController();
    const onRemoteUpdate = jest.fn();

    // Warm-up so uid hydration is done first.
    await SyncService.loadGames(UID);
    await flush();

    // Call 1 is start-up's read (loadGames reads through loadGamesForWrite, real); call 2 is
    // the merge's read inside the lock (held open).
    const realLoad = StorageService.loadGamesForWrite.bind(StorageService);
    let releaseRead!: () => void;
    let calls = 0;
    const loadSpy = jest.spyOn(StorageService, 'loadGamesForWrite').mockImplementation(async () => {
      calls += 1;
      if (calls === 2) await new Promise<void>(res => { releaseRead = res; });
      return realLoad();
    });
    const saveSpy = jest.spyOn(StorageService, 'saveGames');

    await SyncService.loadGames(UID, onRemoteUpdate, controller.signal);
    await flush(); // the merge is inside the lock, waiting on its read
    expect(calls).toBe(2);

    controller.abort(); // account switch during the read
    releaseRead();
    await flush();

    expect(saveSpy).not.toHaveBeenCalled();
    expect(onRemoteUpdate).not.toHaveBeenCalled();
    loadSpy.mockRestore();
    saveSpy.mockRestore();
  });
});

describe('reconcileDeviceOnly (bug-772 rule)', () => {
  const mk = (id: string, extra: Partial<Game> = {}): Game =>
    ({ ...makeGame([{ id: 'A', name: 'Alice' }]), id, syncedAt: undefined, ...extra }) as Game;
  const none = new Set<string>();

  it('keeps and uploads a never-uploaded game that is absent remotely', () => {
    const g = mk('g1');
    const r = reconcileDeviceOnly([g], none, { activeGameId: null, pendingIds: none });
    expect(r).toEqual({ games: [g], upload: ['g1'], dropped: [] });
  });

  it('drops a server-known game (syncedAt) absent remotely', () => {
    const g = mk('g1', { syncedAt: new Date('2026-07-01T00:00:00Z') });
    const r = reconcileDeviceOnly([g], none, { activeGameId: null, pendingIds: none });
    expect(r).toEqual({ games: [], upload: [], dropped: ['g1'] });
  });

  it('drops a server-known game (serverKnown flag) absent remotely', () => {
    const g = mk('g1', { serverKnown: true });
    const r = reconcileDeviceOnly([g], none, { activeGameId: null, pendingIds: none });
    expect(r).toEqual({ games: [], upload: [], dropped: ['g1'] });
  });

  it('keeps the active game, stripped of syncedAt and serverKnown, and uploads it', () => {
    const g = mk('g1', { syncedAt: new Date('2026-07-01T00:00:00Z'), serverKnown: true });
    const r = reconcileDeviceOnly([g], none, { activeGameId: 'g1', pendingIds: none });
    expect(r.upload).toEqual(['g1']);
    expect(r.dropped).toEqual([]);
    expect(r.games).toHaveLength(1);
    expect(r.games[0].syncedAt).toBeUndefined();
    expect(r.games[0].serverKnown).toBeUndefined();
    expect('syncedAt' in r.games[0]).toBe(false);
    expect('serverKnown' in r.games[0]).toBe(false);
    expect(g.syncedAt).toBeDefined();
    expect(g.serverKnown).toBe(true);
  });

  it('uploads an active game that was never server-known, unchanged', () => {
    const g = mk('g1');
    const r = reconcileDeviceOnly([g], none, { activeGameId: 'g1', pendingIds: none });
    expect(r).toEqual({ games: [g], upload: ['g1'], dropped: [] });
  });

  it('passes a game present remotely through as the same object', () => {
    const g = mk('g1', { syncedAt: new Date('2026-07-01T00:00:00Z') });
    const r = reconcileDeviceOnly([g], new Set(['g1']), { activeGameId: null, pendingIds: none });
    expect(r.games[0]).toBe(g);
    expect(r.upload).toEqual([]);
    expect(r.dropped).toEqual([]);
  });

  it('keeps a pending id absent remotely without uploading it', () => {
    const g = mk('g1', { syncedAt: new Date('2026-07-01T00:00:00Z') });
    const r = reconcileDeviceOnly([g], none, { activeGameId: null, pendingIds: new Set(['g1']) });
    expect(r.games[0]).toBe(g);
    expect(r.upload).toEqual([]);
    expect(r.dropped).toEqual([]);
  });

  it('passes a game that is both active and pending through unchanged, syncedAt intact', () => {
    const g = mk('g1', { syncedAt: new Date('2026-07-01T00:00:00Z'), serverKnown: true });
    const r = reconcileDeviceOnly([g], none, { activeGameId: 'g1', pendingIds: new Set(['g1']) });
    expect(r.games[0]).toBe(g);
    expect(r.games[0].syncedAt).toBeDefined();
    expect(r.upload).toEqual([]);
    expect(r.dropped).toEqual([]);
  });

  it('preserves order across a mixed set', () => {
    const a = mk('a');
    const b = mk('b', { serverKnown: true });
    const c = mk('c');
    const r = reconcileDeviceOnly([a, b, c], none, { activeGameId: null, pendingIds: none });
    expect(r.games.map(g => g.id)).toEqual(['a', 'c']);
    expect(r.upload).toEqual(['a', 'c']);
    expect(r.dropped).toEqual(['b']);
  });

  it('returns empty results for empty input', () => {
    expect(reconcileDeviceOnly([], none, { activeGameId: null, pendingIds: none })).toEqual({
      games: [],
      upload: [],
      dropped: [],
    });
  });
});

describe('applyPendingMutations (pure reconciliation)', () => {
  const g = (id: string, players: { id: string; name: string }[]) => {
    const base = makeGame(players);
    return { ...base, id } as Game;
  };

  it('forces the fresh-local version for a game with a pending save', () => {
    const localEdited = g('game1', [{ id: 'A', name: 'Alice' }]);            // B removed locally
    const mergedRemote = g('game1', [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]);
    const out = applyPendingMutations([mergedRemote], [localEdited], new Set(['game1']), new Set());
    expect(out).toHaveLength(1);
    expect(out[0].players.map(p => p.id)).toEqual(['A']);
  });

  it('re-adds a pending-saved game that the merge dropped entirely', () => {
    const localOnly = g('game1', [{ id: 'A', name: 'Alice' }]);
    const out = applyPendingMutations([], [localOnly], new Set(['game1']), new Set());
    expect(out.map(x => x.id)).toEqual(['game1']);
  });

  it('removes a game with a pending delete', () => {
    const remoteStillHasIt = g('game1', [{ id: 'A', name: 'Alice' }]);
    const out = applyPendingMutations([remoteStillHasIt], [], new Set(), new Set(['game1']));
    expect(out).toEqual([]);
  });

  it('leaves non-pending games untouched', () => {
    const other = g('game2', [{ id: 'C', name: 'Cara' }]);
    const out = applyPendingMutations([other], [], new Set(), new Set());
    expect(out).toEqual([other]);
  });

  it('removes a game that is in BOTH saves and deletes (delete wins)', () => {
    const local = g('game1', [{ id: 'A', name: 'Alice' }]);
    const out = applyPendingMutations([local], [local], new Set(['game1']), new Set(['game1']));
    expect(out).toEqual([]);
  });
});

describe('pending-mutations registry protects local edits (Limitation 1)', () => {
  it('keeps a local edit when a strictly-newer remote would otherwise revert it', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    const original = { ...makeGame([{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]), syncedAt: T1 } as Game;
    await StorageService.saveGames([original]);

    // The local edit's Firestore write is still in flight when the merge runs.
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    const edited = { ...original, players: [{ id: 'A', name: 'Alice' }] } as Game;   // B removed
    await SyncService.saveGame(UID, edited);

    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(new Promise<Game[]>(res => { resolveFetch = res; }));
    const delivered: Game[][] = [];
    await SyncService.loadGames(UID, merged => { delivered.push(merged); });

    // Another device's newer state still has B (and a C) — must NOT clobber the local delete of B.
    resolveFetch([{ ...original, players: [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }, { id: 'C', name: 'Cara' }], syncedAt: T2 } as Game]);
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].players.map(p => p.id)).toEqual(['A']);
    expect(delivered[delivered.length - 1][0].players.map(p => p.id)).toEqual(['A']);
  });

  it('loadGames passes its abort signal to the server fetch', async () => {
    const controller = new AbortController();
    await SyncService.loadGames('u1', jest.fn(), controller.signal);
    await flush();
    expect(fetchGamesFromFirestore).toHaveBeenCalledWith('u1', controller.signal);
  });

  it('releases protection once the Firestore write confirms (no permanent lock)', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    const original = { ...makeGame([{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]), syncedAt: T1 } as Game;
    await StorageService.saveGames([original]);

    (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);   // confirms immediately
    await SyncService.saveGame(UID, { ...original, players: [{ id: 'A', name: 'Alice' }] } as Game);
    await flush();   // let the .then clear pendingSaves

    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(new Promise<Game[]>(res => { resolveFetch = res; }));
    await SyncService.loadGames(UID, () => {});
    resolveFetch([{ ...original, players: [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }, { id: 'C', name: 'Cara' }], syncedAt: T2 } as Game]);
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].players.map(p => p.id)).toEqual(['A', 'B', 'C']);   // remote won — protection released
  });

  it('a user switch drops protection immediately (both halves cleared)', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    const original = { ...makeGame([{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]), syncedAt: T1 } as Game;
    await StorageService.saveGames([original]);

    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));   // stays pending
    await SyncService.saveGame(UID, { ...original, players: [{ id: 'A', name: 'Alice' }] } as Game);
    // A user switch drops BOTH halves — GameContext calls clearPendingMutations() and
    // StorageService.clearAll() on the same path. Clearing memory ALONE is process death,
    // which deliberately keeps its markers; see the restart block at the end of this file.
    SyncService.clearPendingMutations();
    await StorageService.savePendingMutations({ uid: null, saves: [], deletes: [], sharedDeletes: [] });

    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(new Promise<Game[]>(res => { resolveFetch = res; }));
    await SyncService.loadGames(UID, () => {});
    resolveFetch([{ ...original, players: [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }, { id: 'C', name: 'Cara' }], syncedAt: T2 } as Game]);
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].players.map(p => p.id)).toEqual(['A', 'B', 'C']);   // no longer protected
  });

  it('keeps protection until the LAST of multiple in-flight saves confirms (ref-counted)', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    const original = { ...makeGame([{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]), syncedAt: T1 } as Game;
    await StorageService.saveGames([original]);

    // Two rapid edits to the SAME game; BOTH Firestore writes are held in flight so we
    // control the confirmation order.
    let resolveSave1!: () => void;
    let resolveSave2!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockReturnValueOnce(new Promise<void>(res => { resolveSave1 = res; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolveSave2 = res; }));

    await SyncService.saveGame(UID, { ...original, players: [{ id: 'A', name: 'Alice' }] } as Game);                          // edit #1: remove B
    await SyncService.saveGame(UID, { ...original, players: [{ id: 'A', name: 'Alice' }, { id: 'C', name: 'Cara' }] } as Game); // edit #2: add C (B still gone)

    // Only the FIRST write confirms. With a plain Set this would delete the shared id and
    // drop protection; with ref-counting the count goes 2 -> 1 and protection holds.
    resolveSave1();
    await flush();

    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(new Promise<Game[]>(res => { resolveFetch = res; }));
    await SyncService.loadGames(UID, () => {});
    // Strictly-newer remote still has B and lacks C — must NOT clobber the still-pending edit #2.
    resolveFetch([{ ...original, players: [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }], syncedAt: T2 } as Game]);
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].players.map(p => p.id)).toEqual(['A', 'C']);   // edit #2 still protected
  });

  it('does not protect a mutation made while signed out (uid null → no registry entry)', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    const original = { ...makeGame([{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]), syncedAt: T1 } as Game;
    await StorageService.saveGames([original]);

    // Signed-out local edit — must NOT mark the registry.
    await SyncService.saveGame(null, { ...original, players: [{ id: 'A', name: 'Alice' }] } as Game);

    // A later signed-in background merge with strictly-newer remote should win (no protection).
    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(new Promise<Game[]>(res => { resolveFetch = res; }));
    await SyncService.loadGames(UID, () => {});
    resolveFetch([{ ...original, players: [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }, { id: 'C', name: 'Cara' }], syncedAt: T2 } as Game]);
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].players.map(p => p.id)).toEqual(['A', 'B', 'C']);   // remote won — not protected
  });

  it('releases protection if the LOCAL write fails (no permanent strand)', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    const original = { ...makeGame([{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }]), syncedAt: T1 } as Game;
    await StorageService.saveGames([original]);

    // Force the local AsyncStorage write to reject exactly once (the saveGame RMW).
    const saveSpy = jest.spyOn(StorageService, 'saveGames').mockRejectedValueOnce(new Error('disk full'));
    await expect(
      SyncService.saveGame(UID, { ...original, players: [{ id: 'A', name: 'Alice' }] } as Game),
    ).rejects.toThrow('disk full');
    saveSpy.mockRestore();

    // The failed save must not have left game1 protected — a newer remote should win.
    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(new Promise<Game[]>(res => { resolveFetch = res; }));
    await SyncService.loadGames(UID, () => {});
    resolveFetch([{ ...original, players: [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }, { id: 'C', name: 'Cara' }], syncedAt: T2 } as Game]);
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].players.map(p => p.id)).toEqual(['A', 'B', 'C']);   // remote won — mark released on failure
  });
});

describe('pending-mutations registry protects local deletes', () => {
  it('does not resurrect a game deleted locally while its Firestore delete is in flight', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    const game = { ...makeGame([{ id: 'A', name: 'Alice' }]), syncedAt: T1 } as Game;
    await StorageService.saveGames([game]);

    (deleteGameFromFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.deleteGame(UID, game.id);

    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(new Promise<Game[]>(res => { resolveFetch = res; }));
    const delivered: Game[][] = [];
    await SyncService.loadGames(UID, merged => { delivered.push(merged); });

    resolveFetch([{ ...game, syncedAt: T2 } as Game]);   // remote still has it, newer
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored).toEqual([]);
    expect(delivered[delivered.length - 1]).toEqual([]);
  });
});

describe('withStorageLock (write serialization, Limitation 2)', () => {
  const delay = (ms: number) => new Promise<void>(res => { setTimeout(res, ms); });

  it('runs concurrently-submitted ops one at a time in submission order', async () => {
    const order: string[] = [];
    const p1 = withStorageLock(async () => { order.push('1-start'); await delay(20); order.push('1-end'); });
    const p2 = withStorageLock(async () => { order.push('2-start'); await delay(0); order.push('2-end'); });
    await Promise.all([p1, p2]);
    expect(order).toEqual(['1-start', '1-end', '2-start', '2-end']);
  });

  it('returns the op result and runs the next op even after a rejection', async () => {
    await expect(withStorageLock(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    const result = await withStorageLock(async () => 42);
    expect(result).toBe(42);
  });
});

describe('reopen-vs-complete cross-device conflict (last-write-wins by syncedAt)', () => {
  const completedLater: Game = {
    ...makeGame([{ id: 'A', name: 'Alice' }]),
    status: 'completed',
    statsCounted: true,
    syncedAt: new Date('2026-07-02T00:00:00Z'),
  };

  it('a completion with the later syncedAt beats an earlier local reopen', async () => {
    const reopenedEarlier: Game = {
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      status: 'active',
      statsCounted: false,
      syncedAt: new Date('2026-07-01T12:00:00Z'),
    };
    await StorageService.saveGames([reopenedEarlier]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([completedLater]);

    await SyncService.loadGames(UID, () => {});
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].status).toBe('completed');
    expect(stored[0].statsCounted).toBe(true);
  });

  it('a reopen with the later syncedAt beats an earlier completion and propagates statsCounted: false', async () => {
    const reopenedLater: Game = {
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      status: 'active',
      statsCounted: false,
      syncedAt: new Date('2026-07-03T00:00:00Z'),
    };
    await StorageService.saveGames([reopenedLater]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([completedLater]);

    await SyncService.loadGames(UID, () => {});
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].status).toBe('active');
    expect(stored[0].statsCounted).toBe(false);
  });
});

describe('payment handles survive repeated app launches (the reported bug)', () => {
  // A handle added in an active game vanished after the SECOND app close.
  //
  // StorageService.loadGames() rebuilt players from a {id, name, completedAt}
  // whitelist, so every read dropped preferredPayment. Launch 1 still looked
  // fine: local syncedAt lags remote by one write (saveGame persists the
  // in-memory game while Firestore stamps serverTimestamp), so remote won the
  // merge and restored the handle — and wrote remote's syncedAt into local.
  // Launch 2 then had local syncedAt EQUAL to remote's, and mergeGames uses a
  // strict `remoteTime > localTime`, so the stripped local copy won and the
  // handle was gone for good.
  it('keeps a handle across two launches even once local syncedAt ties remote', async () => {
    const GAMES_KEY = '@cashcage:games';
    const REMOTE_SYNCED = new Date('2026-07-02T00:00:00Z');
    // Local storage models a genuine legacy on-disk record: seeded as raw JSON, never
    // through the typed Player API (which post-Task 9 has no field to hold this shape —
    // preferredPayment cannot live on an in-memory Player at all). This is exactly what a
    // device that wrote this game before methods/defaultMethod existed still has on disk.
    const rawLegacyGame = (syncedAt: string) => ({
      id: 'game1',
      name: 'Friday Night',
      date: '2026-07-01T00:00:00.000Z',
      status: 'active',
      players: [
        {
          id: 'A',
          name: 'Alice',
          preferredPayment: { method: 'venmo', handle: 'alice-h' },
          savedPlayerId: 'sp_alice',
        },
      ],
      transactions: [],
      createdAt: '2026-07-01T00:00:00.000Z',
      syncedAt,
    });
    // Remote, in contrast, can NEVER be legacy-only shaped: fetchGamesFromFirestore always
    // runs deserializeFirestoreGame, which synthesizes methods/defaultMethod and drops
    // preferredPayment. Model that faithfully rather than a shape production can't produce.
    const remoteWithHandle = (syncedAt: Date): Game => ({
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      players: [
        { id: 'A', name: 'Alice', methods: { venmo: 'alice-h' }, defaultMethod: 'venmo', savedPlayerId: 'sp_alice' },
      ],
      syncedAt,
    });

    // Local lags remote by one write, exactly as saveGame leaves it.
    await AsyncStorage.setItem(GAMES_KEY, JSON.stringify([rawLegacyGame('2026-07-01T00:00:00.000Z')]));
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([remoteWithHandle(REMOTE_SYNCED)]);

    // ---- Launch 1: remote is newer, so it wins and stamps REMOTE_SYNCED locally.
    await SyncService.loadGames(UID, () => {});
    await flush();

    // Post-2.0.3, StorageService.loadGames() synthesizes methods/defaultMethod
    // from a legacy-only record and drops preferredPayment from the in-memory
    // object (see utils/paymentMethods.ts withSynthesizedMethods). The handle
    // itself must still survive — just carried on the new fields.
    const afterFirst = await StorageService.loadGames();
    expect(afterFirst[0].players[0].methods).toEqual({ venmo: 'alice-h' });
    expect(afterFirst[0].players[0].defaultMethod).toBe('venmo');

    // ---- Launch 2: local syncedAt now ties remote, so the LOCAL copy wins the
    // merge. It must still carry the handle — that is the whole bug.
    const secondLaunch = await SyncService.loadGames(UID, () => {});
    await flush();

    expect(secondLaunch[0].players[0].methods).toEqual({ venmo: 'alice-h' });
    expect(secondLaunch[0].players[0].defaultMethod).toBe('venmo');
    expect(secondLaunch[0].players[0].savedPlayerId).toBe('sp_alice');

    const afterSecond = await StorageService.loadGames();
    expect(afterSecond[0].players[0].methods).toEqual({ venmo: 'alice-h' });
    expect(afterSecond[0].players[0].defaultMethod).toBe('venmo');
  });

  it('saving one game does not strip a handle off another game', async () => {
    const gameWithHandle: Game = {
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      id: 'gameA',
      players: [
        { id: 'A', name: 'Alice', methods: { cashapp: 'alice-c' }, defaultMethod: 'cashapp' },
      ],
    };
    const otherGame: Game = { ...makeGame([{ id: 'B', name: 'Bob' }]), id: 'gameB' };
    await StorageService.saveGames([gameWithHandle, otherGame]);

    // saveGame does loadGames -> replace target -> saveGames, so a lossy read
    // damages every untouched game caught in the same write.
    await SyncService.saveGame(UID, { ...otherGame, name: 'Saturday' });

    const stored = await StorageService.loadGames();
    const reloadedA = stored.find(g => g.id === 'gameA')!;
    expect(reloadedA.players[0].methods).toEqual({ cashapp: 'alice-c' });
    expect(reloadedA.players[0].defaultMethod).toBe('cashapp');
  });
});

describe('2.0.2 interop: a stripped remote write wins the merge outright', () => {
  // This pins a DELIBERATE TRADE-OFF, not a bug. Spec §6 originally asked for a test where
  // "local has methods, remote lost them, remote is newer, methods survive" — they do not,
  // and cannot: unionRecoverablePlayerFields only ever fills LOCAL from REMOTE, and a 2.0.2
  // write makes remote the impoverished side. Its write also carries a newer syncedAt, so
  // mergeGames takes the remote copy wholesale by last-write-wins and the union never runs.
  // What survives is the DEFAULT method, carried by the dual-written preferredPayment that
  // 2.0.2 preserves verbatim and this app re-synthesizes into `methods` on read. The
  // non-default methods 2.0.2 could not represent are lost — the same accepted cost spec §4
  // states for the saved pool (a payment set is replaced as a unit, never unioned per key).
  // See the doc comment on unionRecoverablePlayerFields. Spec §2/§6 now say the same.
  it('keeps the default method and drops the non-default ones (accepted cost)', async () => {
    const LOCAL_SYNCED = new Date('2026-07-02T00:00:00Z');
    // Strictly newer: the 2.0.2 device edited the game last, so remote wins outright.
    const REMOTE_SYNCED = new Date('2026-07-03T00:00:00Z');

    const localWithBoth: Game = {
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      players: [
        { id: 'A', name: 'Alice', methods: { venmo: 'a', zelle: 'z' }, defaultMethod: 'venmo' },
      ],
      syncedAt: LOCAL_SYNCED,
    };

    // The 2.0.2 wire shape: its firebaseService deserializer whitelists players down to
    // preferredPayment + savedPlayerId, so a game it edits goes back to Firestore carrying
    // only preferredPayment. Build the remote Game by running the REAL withSynthesizedMethods
    // over that raw player — the same function deserializeFirestoreGame applies per player —
    // rather than hand-writing the post-deserialize shape, so this stays bound to the
    // production read boundary. (@/services/firebaseService itself is mocked at the top of
    // this file, and requireActual would drag firebase/firestore in.)
    const remoteFrom202: Game = {
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      players: [
        withSynthesizedMethods({
          id: 'A',
          name: 'Alice',
          preferredPayment: { method: 'venmo' as const, handle: 'a' },
        }),
      ],
      syncedAt: REMOTE_SYNCED,
    };

    await StorageService.saveGames([localWithBoth]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([remoteFrom202]);

    await SyncService.loadGames(UID, () => {});
    await flush();

    const stored = await StorageService.loadGames();
    // toEqual on the WHOLE map, so zelle's absence is structural rather than a
    // separate assertion that could be deleted on its own.
    expect(stored[0].players[0].methods).toEqual({ venmo: 'a' });
    expect(stored[0].players[0].defaultMethod).toBe('venmo');
  });
});

describe('unionRecoverablePlayerFields — recovering handles the old whitelist stripped', () => {
  const local = (players: any[]): Game => ({ ...makeGame([]), players } as Game);

  it('adopts remote methods/defaultMethod and savedPlayerId when local lost them', () => {
    const result = unionRecoverablePlayerFields(
      local([{ id: 'A', name: 'Alice' }]),
      local([
        { id: 'A', name: 'Alice', methods: { venmo: 'alice-h' }, defaultMethod: 'venmo', savedPlayerId: 'sp_alice' },
      ]),
    );

    expect(result.players[0].methods).toEqual({ venmo: 'alice-h' });
    expect(result.players[0].defaultMethod).toBe('venmo');
    expect(result.players[0].savedPlayerId).toBe('sp_alice');
  });

  it('does NOT resurrect a payment onto a RENAMED player (deliberate unbind)', () => {
    // active.tsx drops methods/defaultMethod + savedPlayerId on rename when the new
    // name matches 0 or 2+ saved entries, so a later edit cannot write back to
    // the wrong saved entry. If that rename is made offline, remote still holds
    // the OLD person's handle — adopting it would show the wrong payee.
    const result = unionRecoverablePlayerFields(
      local([{ id: 'A', name: 'Bob' }]),
      local([
        { id: 'A', name: 'Alice', methods: { venmo: 'alice-h' }, defaultMethod: 'venmo', savedPlayerId: 'sp_alice' },
      ]),
    );

    expect(result.players[0].methods).toBeUndefined();
    expect(result.players[0].savedPlayerId).toBeUndefined();
  });

  it('leaves players absent from remote untouched', () => {
    const input = local([{ id: 'Z', name: 'Zoe' }]);
    const result = unionRecoverablePlayerFields(input, local([]));
    expect(result.players[0].methods).toBeUndefined();
  });

  it('returns the SAME object when nothing is recoverable (no identity churn)', () => {
    const input = local([{ id: 'A', name: 'Alice', methods: { cash: '' }, defaultMethod: 'cash' }]);
    const result = unionRecoverablePlayerFields(
      input,
      local([{ id: 'A', name: 'Alice', methods: { cash: '' }, defaultMethod: 'cash' }]),
    );
    expect(result).toBe(input);
  });

  it('recovers through a real merge when local wins the syncedAt tie', async () => {
    const TIE = new Date('2026-07-02T00:00:00Z');
    const stripped: Game = {
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      syncedAt: TIE,
    };
    // Remote is shaped as fetchGamesFromFirestore actually emits it — via
    // deserializeFirestoreGame, which synthesizes methods/defaultMethod and never
    // carries preferredPayment. A preferredPayment-shaped remote mock cannot occur.
    const remoteIntact: Game = {
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      players: [
        { id: 'A', name: 'Alice', methods: { venmo: 'alice-h' }, defaultMethod: 'venmo', savedPlayerId: 'sp_alice' },
      ],
      syncedAt: TIE,
    };

    await StorageService.saveGames([stripped]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([remoteIntact]);

    await SyncService.loadGames(UID, () => {});
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].players[0].methods).toEqual({ venmo: 'alice-h' });
    expect(stored[0].players[0].defaultMethod).toBe('venmo');
    expect(stored[0].players[0].savedPlayerId).toBe('sp_alice');
  });

  // Ultra review 3.2: a repaired local copy (lists read as []) ties remote on syncedAt;
  // last-write-wins would keep the empty copy forever. Any remote copy replaces it.
  it('a repaired local game loses to the remote copy even on a syncedAt tie', async () => {
    const TIE = new Date('2026-07-02T00:00:00Z');
    const repaired: Game = {
      ...makeGame([]),
      transactions: [],
      listsRepaired: true,
      syncedAt: TIE,
    };
    const remoteIntact: Game = {
      ...makeGame([{ id: 'A', name: 'Alice' }]),
      syncedAt: TIE,
    };

    await StorageService.saveGames([repaired]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([remoteIntact]);

    await SyncService.loadGames(UID, () => {});
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].players.map(p => p.name)).toEqual(['Alice']);
    expect(stored[0].listsRepaired).toBeUndefined();
  });

  // With no remote copy there is nothing for the empty lists to overwrite, so the merge
  // clears the mark and the game syncs again instead of staying device-only for good.
  it('clears the repaired mark when the server has no copy of the game', async () => {
    // Never uploaded (no syncedAt): the server has no copy and never had one, so the
    // device-only rule keeps the game rather than treating it as deleted elsewhere.
    const repaired: Game = { ...makeGame([]), transactions: [], listsRepaired: true, syncedAt: undefined };
    await StorageService.saveGames([repaired]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([]);

    await SyncService.loadGames(UID, () => {});
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored).toHaveLength(1);
    expect(stored[0].listsRepaired).toBeUndefined();
  });

  it('never overwrites a live local map with a stale remote one', () => {
    const input = local([{ id: 'A', name: 'Alice', methods: { cash: '' }, defaultMethod: 'cash' }]);
    const result = unionRecoverablePlayerFields(
      input,
      local([{ id: 'A', name: 'Alice', methods: { venmo: 'stale' }, defaultMethod: 'venmo' }]),
    );
    expect(result.players[0].methods).toEqual({ cash: '' });
    expect(result.players[0].defaultMethod).toBe('cash');
    // Nothing was adopted, so identity must be preserved on the methods/defaultMethod
    // path too — callers rely on this to avoid churning memoised references.
    expect(result).toBe(input);
  });

  it('does not pair a local methods map with a remote defaultMethod (R-16)', () => {
    // The exact input R-16 exists for: local has a map but no default, remote has
    // both. Resolving the two fields independently (lp.defaultMethod ?? rp.defaultMethod)
    // would pair local's map with remote's default — a pair that existed on neither
    // device. If pairing regresses back to independent resolution, this is the one
    // input that flips: the other adopt/no-overwrite tests produce the same result
    // under either implementation and would stay green through such a revert.
    const result = unionRecoverablePlayerFields(
      local([{ id: 'A', name: 'Alice', methods: { venmo: 'v' } }]),
      local([{ id: 'A', name: 'Alice', methods: { zelle: 'z' }, defaultMethod: 'zelle' }]),
    );
    expect(result.players[0].methods).toEqual({ venmo: 'v' });
    expect(result.players[0].defaultMethod).toBeUndefined();
  });
});

describe('deleteGame — the share document dies with the game', () => {
  it('deletes the share document when the game has a shareId', async () => {
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);

    await SyncService.deleteGame(UID, game.id, 'aB3dEfGh1JkLmN0pQrSt');
    await flush();

    expect(deleteSharedGame).toHaveBeenCalledWith('aB3dEfGh1JkLmN0pQrSt');
    expect(deleteGameFromFirestore).toHaveBeenCalledWith(UID, game.id);
  });

  it('does not touch /sharedGames when the game was never shared', async () => {
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);

    await SyncService.deleteGame(UID, game.id);
    await flush();

    expect(deleteSharedGame).not.toHaveBeenCalled();
  });

  it('does not touch /sharedGames when signed out', async () => {
    // No uid means no Firestore identity, so the owner-only delete rule could
    // not pass anyway. The document then survives until the TTL sweeps it —
    // which is why the TTL policy blocks the release.
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);

    await SyncService.deleteGame(null, game.id, 'aB3dEfGh1JkLmN0pQrSt');
    await flush();

    expect(deleteSharedGame).not.toHaveBeenCalled();
  });

  it('still removes the game locally when the share delete rejects', async () => {
    // Fire-and-forget: a failed share delete must not block or throw.
    (deleteSharedGame as jest.Mock).mockRejectedValueOnce(new Error('nope'));
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);

    await SyncService.deleteGame(UID, game.id, 'aB3dEfGh1JkLmN0pQrSt');
    await flush();

    expect(await StorageService.loadGames()).toHaveLength(0);
  });

  it('deleteGame() itself does not await the share delete (a never-settling deleteSharedGame cannot hang it)', async () => {
    // The case above proves deleteSharedGame is not awaited-with-no-catch (a
    // rejection there does not throw out of deleteGame). It cannot distinguish
    // that from an awaited-but-internally-caught call, because local removal
    // happens earlier in deleteGame either way and the test awaits + flushes
    // regardless of which shape deleteGame uses internally.
    //
    // That distinction matters: offline, deleteDoc under memoryLocalCache never
    // settles — it neither resolves nor rejects (see syncService.ts's deleteGame
    // docstring). If deleteGame awaited deleteSharedGame — even inside a
    // try/catch — an offline share delete would hang deleteGame forever, and
    // with it GameContext.deleteGame and the delete-confirm UI. Making the mock
    // never settle and asserting deleteGame() still resolves is what actually
    // rules that out.
    (deleteSharedGame as jest.Mock).mockReturnValueOnce(new Promise(() => {}));
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);

    await SyncService.deleteGame(UID, game.id, 'aB3dEfGh1JkLmN0pQrSt');
    await flush();

    expect(await StorageService.loadGames()).toHaveLength(0);
  });
});

describe('process restart drops protection for an unpushed edit (the reported 2.0.2 bug)', () => {
  const T1 = new Date('2026-07-01T00:00:00Z');
  const T2 = new Date('2026-07-02T00:00:00Z');

  const tx = (id: string, amount: number) => ({
    id,
    playerId: 'A',
    type: 'buyin' as const,
    amount,
    timestamp: new Date('2026-07-01T12:00:00Z'),
  });

  const withTx = (transactions: ReturnType<typeof tx>[], syncedAt: Date): Game =>
    ({ ...makeGame([{ id: 'A', name: 'Alice' }]), transactions, syncedAt } as Game);

  it('keeps a buy-in whose Firestore write never acked before the app was reclaimed', async () => {
    // --- Launch 1 ---------------------------------------------------------
    // In sync with remote: one buy-in, stamped T1 by the server on the last write.
    await StorageService.saveGames([withTx([tx('t1', 20)], T1)]);

    // Edit 1 — add t2. The local Game still carries syncedAt T1: nothing writes the
    // server stamp back (firebaseService.ts:401 strips syncedAt from the payload, :404
    // replaces it with serverTimestamp(), saveGameToFirestore returns void). This write
    // ACKS, so the server moves to T2 while local stays on T1 with identical content.
    (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);
    await SyncService.saveGame(UID, withTx([tx('t1', 20), tx('t2', 20)], T1));
    await flush();   // the ack clears this game from pendingSaves

    // Edit 2 — add t3. Reaches AsyncStorage, but its Firestore write never acks
    // (phone locked / weak signal). Local content is now strictly ahead of remote
    // while still carrying the STALE T1.
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.saveGame(UID, withTx([tx('t1', 20), tx('t2', 20), tx('t3', 20)], T1));

    // --- iOS reclaims the suspended app -----------------------------------
    // Module state dies with the process: pendingSaves is empty on relaunch and the
    // un-acked write goes with it. AsyncStorage survives. This stands in for process
    // death — unlike the user-switch case the clearPendingMutations test above models,
    // dropping protection here is what destroys data.
    SyncService.clearPendingMutations();

    // --- Launch 2 ---------------------------------------------------------
    // The server still holds the edit-1 state stamped T2: OLDER content, NEWER
    // timestamp. mergeGames (syncService.ts:251-256) takes it and t3 is destroyed.
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([
      withTx([tx('t1', 20), tx('t2', 20)], T2),
    ]);
    const delivered: Game[][] = [];
    await SyncService.loadGames(UID, merged => { delivered.push(merged); });
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].transactions.map(t => t.id)).toEqual(['t1', 't2', 't3']);
    expect(delivered[delivered.length - 1][0].transactions.map(t => t.id)).toEqual(['t1', 't2', 't3']);
  });

  // Control for the fix, not for the bug: this one passes TODAY and must keep passing.
  // Without it, a fix could read "remote is a superset -> take remote, else keep local"
  // and go green on the case above while silently reverting a real cross-device delete.
  // Only a durable per-game dirty flag satisfies both.
  it('still takes a genuinely newer remote when local has NO unpushed edit', async () => {
    await StorageService.saveGames([withTx([tx('t1', 20)], T1)]);

    // Every local write acked, so nothing is unpushed when the process dies.
    (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);
    await SyncService.saveGame(UID, withTx([tx('t1', 20), tx('t2', 20)], T1));
    await flush();
    SyncService.clearPendingMutations();   // process death, as above

    // Another device removed t2 and added t4, stamped T2. That is a real edit and
    // must win — local is stale here, not ahead.
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([
      withTx([tx('t1', 20), tx('t4', 50)], T2),
    ]);
    await SyncService.loadGames(UID, () => {});
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].transactions.map(t => t.id)).toEqual(['t1', 't4']);
  });

  it('does not resurrect a game whose delete never acked before the app was reclaimed', async () => {
    await StorageService.saveGames([withTx([tx('t1', 20)], T1)]);

    (deleteGameFromFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.deleteGame(UID, 'game1');

    SyncService.clearPendingMutations();   // process death — durable markers survive

    // mergeGames re-adds a remote-only game unconditionally (syncService.ts:246-248),
    // so without a durable delete marker this comes straight back. No timestamp is
    // involved: this half of the bug needs no stale syncedAt at all.
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([withTx([tx('t1', 20)], T2)]);
    const delivered: Game[][] = [];
    await SyncService.loadGames(UID, merged => { delivered.push(merged); });
    await flush();

    expect(await StorageService.loadGames()).toEqual([]);
    expect(delivered[delivered.length - 1]).toEqual([]);
  });

  it('re-pushes the unacked write on the next launch and clears the marker on ack', async () => {
    await StorageService.saveGames([withTx([tx('t1', 20)], T1)]);
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.saveGame(UID, withTx([tx('t1', 20), tx('t2', 20)], T1));

    SyncService.clearPendingMutations();   // process death
    (saveGameToFirestore as jest.Mock).mockReset();
    (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);   // network is back

    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([withTx([tx('t1', 20)], T2)]);
    await SyncService.loadGames(UID, () => {});
    await flush();

    // The push carries t2 — the transaction the server never received. Protection alone
    // would have kept it on the device and never got it off there.
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
    const pushed = (saveGameToFirestore as jest.Mock).mock.calls[0][1] as Game;
    expect(pushed.transactions.map(t => t.id)).toEqual(['t1', 't2']);

    // And the ack cleared the marker, so nothing stays protected.
    expect(await StorageService.loadPendingMutations()).toEqual({ uid: UID, saves: [], deletes: [], sharedDeletes: [] });
  });

  it('lets a newer remote win on the launch after the re-push acked (no permanent lock)', async () => {
    await StorageService.saveGames([withTx([tx('t1', 20)], T1)]);
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.saveGame(UID, withTx([tx('t1', 20), tx('t2', 20)], T1));

    SyncService.clearPendingMutations();   // process death
    (saveGameToFirestore as jest.Mock).mockReset();
    (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);

    // Launch 2: re-push acks, marker clears.
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([withTx([tx('t1', 20)], T2)]);
    await SyncService.loadGames(UID, () => {});
    await flush();

    // Launch 3: another device's newer state must now win — the game is no longer
    // protected, which is the failure mode a protect-only fix would have shipped.
    const T3 = new Date('2026-07-03T00:00:00Z');
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([
      withTx([tx('t1', 20), tx('t2', 20), tx('t5', 99)], T3),
    ]);
    await SyncService.loadGames(UID, () => {});
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored[0].transactions.map(t => t.id)).toEqual(['t1', 't2', 't5']);
  });

  it('re-pushes a hydrated marker once even when loadGames runs again on reconnect', async () => {
    await StorageService.saveGames([withTx([tx('t1', 20)], T1)]);
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.saveGame(UID, withTx([tx('t1', 20), tx('t2', 20)], T1));

    SyncService.clearPendingMutations();   // process death
    (saveGameToFirestore as jest.Mock).mockReset();
    // Still stuck, so the marker is NOT cleared between the two loads — the only thing
    // stopping a second push is the hydratedIds drain, not the ack.
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));

    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([withTx([tx('t1', 20)], T2)]);
    await SyncService.loadGames(UID, () => {});
    await flush();
    await SyncService.loadGames(UID, () => {});   // NetworkContext reconnect re-sync
    await flush();

    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
    // Still marked, so the edit is still protected across both loads.
    expect(await StorageService.loadPendingMutations()).toEqual({ uid: UID, saves: ['game1'], deletes: [], sharedDeletes: [] });
    expect((await StorageService.loadGames())[0].transactions.map(t => t.id)).toEqual(['t1', 't2']);
  });

  it('discards markers left behind by another account instead of pushing them', async () => {
    // GameContext swallows a failed StorageService.clearAll() on user switch, so this
    // state is reachable: the previous account's games AND markers both survive. The
    // outbox is a PUSH path, so hydrating these would write user1's game into user2's
    // Firestore collection.
    await StorageService.saveGames([withTx([tx('t1', 20), tx('t2', 20)], T1)]);
    await StorageService.savePendingMutations({ uid: UID, saves: ['game1'], deletes: [], sharedDeletes: [] });

    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([]);
    await SyncService.loadGames('a-different-user', () => {});
    await flush();

    expect(saveGameToFirestore).not.toHaveBeenCalled();
    expect(deleteGameFromFirestore).not.toHaveBeenCalled();
    // Dropped and restamped, so they cannot be picked up on a later launch either.
    expect(await StorageService.loadPendingMutations()).toEqual({
      uid: 'a-different-user', saves: [], deletes: [], sharedDeletes: [],
    });
  });

  it('carries a full payment method set through the re-push, not just the default', async () => {
    // The outbox pushes a game read back through StorageService.loadGames (which runs
    // withSynthesizedMethods) and out through saveGameToFirestore (which runs
    // withLegacyPayment). None of the tests above exercise a payment handle on that
    // round-trip, and a non-default method lost here would be silent.
    const paid = {
      ...withTx([tx('t1', 20)], T1),
      players: [{
        id: 'A',
        name: 'Alice',
        methods: { venmo: '@alice', zelle: 'alice@example.com' },
        defaultMethod: 'zelle',
      }],
    } as unknown as Game;
    await StorageService.saveGames([paid]);

    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.saveGame(UID, { ...paid, transactions: [tx('t1', 20), tx('t2', 20)] } as Game);

    SyncService.clearPendingMutations();   // process death
    (saveGameToFirestore as jest.Mock).mockReset();
    (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);

    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([]);
    await SyncService.loadGames(UID, () => {});
    await flush();

    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
    const pushed = (saveGameToFirestore as jest.Mock).mock.calls[0][1] as Game;
    expect(pushed.transactions.map(t => t.id)).toEqual(['t1', 't2']);
    // Both methods survive, and the default is still the default.
    expect(pushed.players[0].methods).toEqual({ venmo: '@alice', zelle: 'alice@example.com' });
    expect(pushed.players[0].defaultMethod).toBe('zelle');
  });

  it('hydrates once per uid, so a reconnect re-sync does not wait on the storage lock', async () => {
    await StorageService.saveGames([withTx([tx('t1', 20)], T1)]);
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.saveGame(UID, withTx([tx('t1', 20), tx('t2', 20)], T1));
    SyncService.clearPendingMutations();   // process death

    const spy = jest.spyOn(StorageService, 'loadPendingMutations');
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([]);

    await SyncService.loadGames(UID, () => {});
    await flush();
    await SyncService.loadGames(UID, () => {});   // NetworkContext reconnect re-sync
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);

    // A uid CHANGE must still re-check, or another account's markers go unexamined.
    await SyncService.loadGames('a-different-user', () => {});
    await flush();
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe('bug-418: the share link dies with the game even when its delete died with the process', () => {
  // The reported failure: delete a SHARED game, kill the app before the
  // /sharedGames delete acks, and the link keeps serving player names, amounts,
  // settlements and payment handles. The owner believes they revoked it.
  //
  // The bug-412 outbox covered /users/{uid}/games only. deleteSharedGame was left
  // as a bare fire-and-forget call, so nothing on the device remembered the
  // shareId once the local game row was gone — and under memoryLocalCache an
  // offline deleteDoc hangs rather than rejects, so it survives exactly as long
  // as the JS context iOS is about to reclaim.
  const SHARE = 'aB3dEfGh1JkLmN0pQrSt';
  const T1 = new Date('2026-07-01T00:00:00Z');

  const shared = () =>
    ({ ...makeGame([{ id: 'A', name: 'Alice' }]), shareId: SHARE, syncedAt: T1 }) as Game;

  it('re-pushes a share delete that never acked before the app was reclaimed (the bug)', async () => {
    await StorageService.saveGames([shared()]);

    // Both deletes hang — what an offline deleteDoc actually does here.
    (deleteGameFromFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    (deleteSharedGame as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.deleteGame(UID, 'game1', SHARE);
    await flush();

    SyncService.clearPendingMutations();   // process death — durable markers survive
    (deleteGameFromFirestore as jest.Mock).mockReset();
    (deleteGameFromFirestore as jest.Mock).mockResolvedValue(undefined);
    (deleteSharedGame as jest.Mock).mockReset();
    (deleteSharedGame as jest.Mock).mockResolvedValue(undefined);   // network is back

    await SyncService.loadGames(UID, () => {});
    await flush();

    expect(deleteSharedGame).toHaveBeenCalledWith(SHARE);
    expect(await StorageService.loadPendingMutations()).toEqual({
      uid: UID, saves: [], deletes: [], sharedDeletes: [],
    });
  });

  it('still retries the share delete on a launch where the GAME delete has already acked', async () => {
    // The two halves clear independently: the game delete can ack on launch 2 while
    // the share delete hangs again. That leaves deletes: [] with sharedDeletes still
    // set — and an outbox gated only on the gameId set would return early here and
    // strand the share document permanently, which is the whole bug.
    await StorageService.savePendingMutations({
      uid: UID, saves: [], deletes: [], sharedDeletes: [SHARE],
    });

    await SyncService.loadGames(UID, () => {});
    await flush();

    expect(deleteSharedGame).toHaveBeenCalledWith(SHARE);
    expect(deleteGameFromFirestore).not.toHaveBeenCalled();
    expect(await StorageService.loadPendingMutations()).toEqual({
      uid: UID, saves: [], deletes: [], sharedDeletes: [],
    });
  });

  it('leaves no marker when the share delete acks, so later launches push nothing', async () => {
    // The control for the two above. Without it a fix could mark and never clear,
    // re-deleting the same shareId on every launch forever.
    await StorageService.saveGames([shared()]);
    await SyncService.deleteGame(UID, 'game1', SHARE);
    await flush();

    expect(await StorageService.loadPendingMutations()).toEqual({
      uid: UID, saves: [], deletes: [], sharedDeletes: [],
    });

    SyncService.clearPendingMutations();   // process death, nothing left to restore
    (deleteSharedGame as jest.Mock).mockClear();
    await SyncService.loadGames(UID, () => {});
    await flush();

    expect(deleteSharedGame).not.toHaveBeenCalled();
  });

  it('pushes a hydrated share delete once even when loadGames runs again on reconnect', async () => {
    await StorageService.savePendingMutations({
      uid: UID, saves: [], deletes: [], sharedDeletes: [SHARE],
    });
    // Still stuck, so the marker is not cleared between the two loads — the only
    // thing stopping a second push is the hydration drain, not the ack.
    (deleteSharedGame as jest.Mock).mockReturnValue(new Promise<void>(() => {}));

    await SyncService.loadGames(UID, () => {});
    await flush();
    await SyncService.loadGames(UID, () => {});   // NetworkContext reconnect re-sync
    await flush();

    expect(deleteSharedGame).toHaveBeenCalledTimes(1);
    expect(await StorageService.loadPendingMutations()).toEqual({
      uid: UID, saves: [], deletes: [], sharedDeletes: [SHARE],
    });
  });

  it('leaves no share marker when the LOCAL delete write fails', async () => {
    // Same rule as the save/delete halves: a failed local write must not leave a
    // durable marker for a deletion that never happened locally. Here the stakes
    // run the OTHER way — the game and its link both still exist, so a stranded
    // marker makes the next launch revoke a share link the user never revoked.
    await StorageService.saveGames([shared()]);
    const saveSpy = jest.spyOn(StorageService, 'saveGames').mockRejectedValueOnce(new Error('disk full'));
    await expect(SyncService.deleteGame(UID, 'game1', SHARE)).rejects.toThrow('disk full');
    saveSpy.mockRestore();

    expect(deleteSharedGame).not.toHaveBeenCalled();

    // Asserting the marker file right here would prove nothing: the write that
    // failed is the same one that would have persisted the marker, so nothing
    // reached disk either way. It is the NEXT successful write that flushes the
    // in-memory set out — that is where a stranded marker becomes durable.
    await SyncService.saveGame(UID, shared());
    await flush();

    expect(await StorageService.loadPendingMutations()).toEqual({
      uid: UID, saves: [], deletes: [], sharedDeletes: [],
    });

    SyncService.clearPendingMutations();   // process death
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([shared()]);   // the server still lists it
    await SyncService.loadGames(UID, () => {});
    await flush();
    expect(deleteSharedGame).not.toHaveBeenCalled();
    expect(await StorageService.loadGames()).toHaveLength(1);   // the game is still here
  });

  it('discards a share-delete marker left behind by another account', async () => {
    // firestore.rules only lets the owner delete, so pushing another account's
    // shareId would be denied on every launch forever.
    await StorageService.savePendingMutations({
      uid: UID, saves: [], deletes: [], sharedDeletes: [SHARE],
    });

    await SyncService.loadGames('a-different-user', () => {});
    await flush();

    expect(deleteSharedGame).not.toHaveBeenCalled();
    expect(await StorageService.loadPendingMutations()).toEqual({
      uid: 'a-different-user', saves: [], deletes: [], sharedDeletes: [],
    });
  });

  it('hydrates a marker file written before sharedDeletes existed', async () => {
    // Devices already in the field carry {uid, saves, deletes} with no third key.
    // It must hydrate as an empty list, not throw and not lose the other halves.
    await AsyncStorage.setItem(
      '@cashcage:pendingMutations',
      JSON.stringify({ uid: UID, saves: [], deletes: ['game1'] }),
    );

    await SyncService.loadGames(UID, () => {});
    await flush();

    expect(deleteGameFromFirestore).toHaveBeenCalledWith(UID, 'game1');
    expect(deleteSharedGame).not.toHaveBeenCalled();
  });
});

describe('in-session retry of rejected writes (bug-384 / outbox follow-up)', () => {
  const denied = () => Object.assign(new Error('denied'), { code: 'permission-denied' });
  // Fake-timer twin of flush(): drains microtasks and the AsyncStorage work between them.
  const settle = async () => {
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(0);
  };
  const advance = async (ms: number) => {
    await jest.advanceTimersByTimeAsync(ms);
    await settle();
  };
  const savedMarkers = async () => (await StorageService.loadPendingMutations()).saves;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    SyncService.clearPendingMutations();
    (isFirestoreOfflineError as jest.Mock).mockImplementation(() => false);
    jest.useRealTimers();
  });

  it('rejected save is retried after 30s and the ack clears the marker', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied()).mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);

    await advance(29_999);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);
    // The ack stamps the local-only serverKnown flag after the send; the sent copy predates it.
    const { serverKnown: _ack, ...stored } = (await StorageService.loadGames())[0];
    expect((saveGameToFirestore as jest.Mock).mock.calls[1][1]).toEqual(stored);
    expect(await savedMarkers()).toEqual([]);
  });

  it('marker survives the reject', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValue(denied());
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    const edited = { ...makeGame([{ id: 'A', name: 'Alice' }]), syncedAt: T1 } as Game;

    await SyncService.saveGame(UID, edited);
    await settle();
    expect(await savedMarkers()).toEqual(['game1']);

    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([
      { ...edited, players: [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }], syncedAt: T2 } as Game,
    ]);
    await SyncService.loadGames(UID, () => {});
    await settle();

    const [stored] = await StorageService.loadGames();
    expect(stored.players.map(p => p.id)).toEqual(['A']);
    expect(await savedMarkers()).toEqual(['game1']);
  });

  it('permanent reject keeps retrying at the cap', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValue(denied());
    await SyncService.saveGame(UID, makeGame([{ id: 'A', name: 'Alice' }]));
    await settle();

    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);
    await advance(120_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(3);
    await advance(600_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(4);
    await advance(600_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(5);
    expect(await savedMarkers()).toEqual(['game1']);

    await advance(599_999);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(5);
  });

  it('ack resets the backoff', async () => {
    (saveGameToFirestore as jest.Mock)
      .mockRejectedValueOnce(denied())
      .mockRejectedValueOnce(denied())
      .mockResolvedValueOnce(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await SyncService.saveGame(UID, game);
    await settle();
    await advance(30_000);
    await advance(120_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(3);
    expect(await savedMarkers()).toEqual([]);

    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied()).mockResolvedValue(undefined);
    await SyncService.saveGame(UID, game);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(4);
    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(5);
  });

  it('retry ack does not release a later in-flight save', async () => {
    let resolveHeld!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockRejectedValueOnce(denied())
      .mockReturnValueOnce(new Promise<void>(res => { resolveHeld = res; }))
      .mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);
    await settle();
    await SyncService.saveGame(UID, { ...game, name: 'Edited' } as Game);
    await settle();

    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(3);
    expect(await savedMarkers()).toEqual(['game1']);

    resolveHeld();
    await settle();
    expect(await savedMarkers()).toEqual([]);
  });

  it('rejected save then delete retries as a delete', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValue(denied());
    (deleteGameFromFirestore as jest.Mock).mockRejectedValueOnce(denied()).mockResolvedValue(undefined);

    await SyncService.saveGame(UID, makeGame([{ id: 'A', name: 'Alice' }]));
    await settle();
    await SyncService.deleteGame(UID, 'game1');
    await settle();

    await advance(30_000);
    expect(deleteGameFromFirestore).toHaveBeenCalledTimes(2);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
    expect((await StorageService.loadPendingMutations()).deletes).toEqual([]);
  });

  it('a rejected save that a delete superseded is not re-sent alongside the live delete', async () => {
    let rejectSave!: (e: unknown) => void;
    let resolveDelete!: () => void;
    (saveGameToFirestore as jest.Mock).mockReturnValueOnce(new Promise<void>((_, rej) => { rejectSave = rej; }));
    (deleteGameFromFirestore as jest.Mock).mockReturnValueOnce(new Promise<void>(res => { resolveDelete = res; }));

    await SyncService.saveGame(UID, makeGame([{ id: 'A', name: 'Alice' }]));
    await SyncService.deleteGame(UID, 'game1');   // supersedes the in-flight save
    await settle();
    rejectSave(denied());
    await settle();

    await advance(600_000);
    expect(deleteGameFromFirestore).toHaveBeenCalledTimes(1);   // only the live delete

    resolveDelete();
    await settle();
    expect((await StorageService.loadPendingMutations()).deletes).toEqual([]);
  });

  it('rejected share delete is retried', async () => {
    const transient = Object.assign(new Error('timeout'), { code: 'deadline-exceeded' });
    (deleteSharedGame as jest.Mock).mockRejectedValueOnce(transient).mockResolvedValue(undefined);
    await StorageService.saveGames([makeGame([{ id: 'A', name: 'Alice' }])]);

    await SyncService.deleteGame(UID, 'game1', 'share1');
    await settle();
    expect(deleteSharedGame).toHaveBeenCalledTimes(1);

    await advance(30_000);
    expect(deleteSharedGame).toHaveBeenCalledTimes(2);
    expect((await StorageService.loadPendingMutations()).sharedDeletes).toEqual([]);
  });

  it('drops a share delete refused with permission-denied', async () => {
    // The rules allow the delete only when the share doc exists and is the caller's,
    // so a refusal means "already gone" or "not yours": a retry can never succeed.
    (deleteSharedGame as jest.Mock).mockRejectedValue(denied());
    await StorageService.saveGames([makeGame([{ id: 'A', name: 'Alice' }])]);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await SyncService.deleteGame(UID, 'game1', 'share1');
      await settle();
      expect(deleteSharedGame).toHaveBeenCalledTimes(1);

      await advance(600_000);
      expect(deleteSharedGame).toHaveBeenCalledTimes(1);
      expect((await StorageService.loadPendingMutations()).sharedDeletes).toEqual([]);
      const shareWarns = warn.mock.calls.filter(c => String(c[0]).includes('share'));
      expect(shareWarns).toHaveLength(1);
      expect(String(shareWarns[0][0])).toContain('dropping it');
    } finally {
      warn.mockRestore();
    }
  });

  it('still retries a share delete that failed offline', async () => {
    const offline = Object.assign(new Error('offline'), { code: 'unavailable' });
    (deleteSharedGame as jest.Mock).mockRejectedValueOnce(offline).mockResolvedValue(undefined);
    await StorageService.saveGames([makeGame([{ id: 'A', name: 'Alice' }])]);

    await SyncService.deleteGame(UID, 'game1', 'share1');
    await settle();
    expect(deleteSharedGame).toHaveBeenCalledTimes(1);
    expect((await StorageService.loadPendingMutations()).sharedDeletes).toEqual(['share1']);

    // Offline waits for the reconnect re-sync, which flushes the outbox.
    await SyncService.loadGames(UID, () => {});
    await settle();
    expect(deleteSharedGame).toHaveBeenCalledTimes(2);
    expect((await StorageService.loadPendingMutations()).sharedDeletes).toEqual([]);
  });

  it('rejected outbox re-send is retried in the same session', async () => {
    await StorageService.saveGames([makeGame([{ id: 'A', name: 'Alice' }])]);
    await StorageService.savePendingMutations({ uid: UID, saves: ['game1'], deletes: [], sharedDeletes: [] });
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied()).mockResolvedValue(undefined);

    await SyncService.loadGames(UID, () => {});
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);

    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);
    expect(await savedMarkers()).toEqual([]);
  });

  it('offline reject does not start the timer but reconnect re-sends it', async () => {
    const offline = Object.assign(new Error('offline'), { code: 'unavailable' });
    (isFirestoreOfflineError as jest.Mock).mockImplementation(err => err === offline);
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(offline).mockResolvedValue(undefined);

    await SyncService.saveGame(UID, makeGame([{ id: 'A', name: 'Alice' }]));
    await settle();
    await advance(600_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);

    await SyncService.loadGames(UID, () => {});   // GameContext's reconnect re-sync
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);
    expect(await savedMarkers()).toEqual([]);
  });

  it('unsavedGameCount counts saves and deletes once per game', async () => {
    const held: (() => void)[] = [];
    const hold = () => new Promise<void>(res => { held.push(res); });
    (saveGameToFirestore as jest.Mock).mockImplementation(hold);
    (deleteGameFromFirestore as jest.Mock).mockImplementation(hold);
    const game1 = makeGame([{ id: 'A', name: 'Alice' }]);
    const game2 = { ...game1, id: 'game2' } as Game;
    await StorageService.saveGames([game1, game2]);

    await SyncService.saveGame(UID, game1);
    await SyncService.saveGame(UID, game1);
    await SyncService.deleteGame(UID, 'game2');
    await settle();
    expect(SyncService.unsavedGameCount([])).toBe(2);

    held.forEach(release => release());
    await settle();
    expect(SyncService.unsavedGameCount([])).toBe(0);

    (saveGameToFirestore as jest.Mock).mockRejectedValue(denied());
    await SyncService.saveGame(UID, game1);
    await settle();
    expect(SyncService.unsavedGameCount([])).toBe(1);
  });

  it('two rejects of one game before the retry are both released by its ack', async () => {
    (saveGameToFirestore as jest.Mock)
      .mockRejectedValueOnce(denied())
      .mockRejectedValueOnce(denied())
      .mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);
    await SyncService.saveGame(UID, { ...game, name: 'Edited' } as Game);
    await settle();

    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(3);
    expect(await savedMarkers()).toEqual([]);
    expect(SyncService.unsavedGameCount([])).toBe(0);
  });

  it('a reject queued behind a superseded entry keeps its own reference and is re-sent', async () => {
    (saveGameToFirestore as jest.Mock)
      .mockRejectedValueOnce(denied())
      .mockRejectedValueOnce(denied())
      .mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);         // rejected, queued
    await settle();
    await SyncService.deleteGame(UID, 'game1');    // supersedes it (acks)
    await settle();
    await SyncService.saveGame(UID, { ...game, name: 'Back' } as Game);   // rejected too
    await settle();

    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(3);
    expect(await savedMarkers()).toEqual([]);
  });

  it('a late ack of a superseded save does not release a re-save that later rejects (bug-439)', async () => {
    let resolveA!: () => void;
    let rejectB!: (e: unknown) => void;
    (saveGameToFirestore as jest.Mock)
      .mockReturnValueOnce(new Promise<void>(res => { resolveA = res; }))
      .mockReturnValueOnce(new Promise<void>((_, rej) => { rejectB = rej; }))
      .mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);                                  // A, held
    await SyncService.deleteGame(UID, 'game1');                             // supersedes A
    await settle();
    await SyncService.saveGame(UID, { ...game, name: 'Back' } as Game);     // B, held
    await settle();

    resolveA();                                                             // late ack of A
    await settle();
    expect(await savedMarkers()).toEqual(['game1']);

    rejectB(denied());
    await settle();
    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(3);
    expect(await savedMarkers()).toEqual([]);
  });

  it('a send whose storage write finishes after later supersedes keeps its own generation (bug-439)', async () => {
    let resolveA!: () => void;
    let resolveB!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockReturnValueOnce(new Promise<void>(res => { resolveA = res; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolveB = res; }));
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    // Not awaited one by one: the supersedes run before A's storage lock finishes.
    const pA = SyncService.saveGame(UID, game);
    const pD = SyncService.deleteGame(UID, 'game1');
    const pB = SyncService.saveGame(UID, { ...game, name: 'Back' } as Game);
    await Promise.all([pA, pD, pB]);
    await settle();

    resolveA();
    await settle();
    expect(await savedMarkers()).toEqual(['game1']);

    resolveB();
    await settle();
    expect(await savedMarkers()).toEqual([]);
  });

  it('a late reject of a superseded save is not re-queued over a re-save (bug-439)', async () => {
    let rejectA!: (e: unknown) => void;
    let resolveB!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockReturnValueOnce(new Promise<void>((_, rej) => { rejectA = rej; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolveB = res; }))
      .mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);                                  // A, held
    await SyncService.deleteGame(UID, 'game1');                             // supersedes A
    await settle();
    await SyncService.saveGame(UID, { ...game, name: 'Back' } as Game);     // B, held
    await settle();

    rejectA(denied());                                                      // late reject of A
    await settle();
    await advance(30_000);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);                   // no stale retry
    expect(await savedMarkers()).toEqual(['game1']);

    resolveB();
    await settle();
    expect(await savedMarkers()).toEqual([]);
  });

  it('a late ack of a superseded delete does not release a re-delete (bug-439 mirror)', async () => {
    let resolveD1!: () => void;
    let resolveD2!: () => void;
    (deleteGameFromFirestore as jest.Mock)
      .mockReturnValueOnce(new Promise<void>(res => { resolveD1 = res; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolveD2 = res; }));
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);

    await SyncService.deleteGame(UID, 'game1');                             // D1, held
    await settle();
    await SyncService.saveGame(UID, game);                                  // S supersedes D1
    await settle();
    await SyncService.deleteGame(UID, 'game1');                             // D2, held
    await settle();

    resolveD1();
    await settle();
    expect((await StorageService.loadPendingMutations()).deletes).toEqual(['game1']);

    resolveD2();
    await settle();
    expect((await StorageService.loadPendingMutations()).deletes).toEqual([]);
  });

  it('a late ack of a flushed delete retry does not release a re-delete (bug-439 flush path)', async () => {
    let resolveD1!: () => void;
    let resolveD2!: () => void;
    (deleteGameFromFirestore as jest.Mock)
      .mockRejectedValueOnce(denied())
      .mockReturnValueOnce(new Promise<void>(res => { resolveD1 = res; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolveD2 = res; }));
    (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);

    await SyncService.deleteGame(UID, 'game1');                             // rejects, queued
    await settle();
    await advance(30_000);                                                  // flush re-sends the delete: D1, held
    await settle();
    await SyncService.saveGame(UID, game);                                  // supersedes D1, resolves
    await settle();
    await SyncService.deleteGame(UID, 'game1');                             // D2, held
    await settle();

    resolveD1();                                                            // late ack of the flush delete
    await settle();
    expect((await StorageService.loadPendingMutations()).deletes).toEqual(['game1']);

    resolveD2();
    await settle();
    expect((await StorageService.loadPendingMutations()).deletes).toEqual([]);
  });

  it('a late ack of a flushed save retry does not release a re-save (bug-439 flush path)', async () => {
    let resolveS1!: () => void;
    let resolveS2!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockRejectedValueOnce(denied())
      .mockReturnValueOnce(new Promise<void>(res => { resolveS1 = res; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolveS2 = res; }));
    (deleteGameFromFirestore as jest.Mock).mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);

    await SyncService.saveGame(UID, game);                                  // rejects, queued
    await settle();
    await advance(30_000);                                                  // flush re-sends the save: S1, held
    await settle();
    await SyncService.deleteGame(UID, 'game1');                             // supersedes S1, resolves
    await settle();
    await SyncService.saveGame(UID, game);                                  // S2, held
    await settle();

    resolveS1();                                                            // late ack of the flush save
    await settle();
    expect(await savedMarkers()).toEqual(['game1']);

    resolveS2();
    await settle();
    expect(await savedMarkers()).toEqual([]);
  });

  it('stale ack across clearPendingMutations does not release the new session marker', async () => {
    let resolveOld!: () => void;
    let resolveNew!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockReturnValueOnce(new Promise<void>(res => { resolveOld = res; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolveNew = res; }));
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);                                  // old session send, held
    await settle();
    SyncService.clearPendingMutations();                                    // sign-out
    await SyncService.saveGame(UID, { ...game, name: 'New' } as Game);      // same user back, held
    await settle();

    resolveOld();                                                           // stale ack lands
    await settle();
    expect(await savedMarkers()).toEqual(['game1']);                        // new session still protected

    resolveNew();
    await settle();
    expect(await savedMarkers()).toEqual([]);
  });

  it('stale reject across clearPendingMutations is not re-queued over the new session', async () => {
    let rejectOld!: (e: unknown) => void;
    let resolveNew!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockReturnValueOnce(new Promise<void>((_, rej) => { rejectOld = rej; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolveNew = res; }))
      .mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);
    await settle();
    SyncService.clearPendingMutations();
    await SyncService.saveGame(UID, { ...game, name: 'New' } as Game);
    await settle();

    rejectOld(denied());                                                    // stale reject lands
    await settle();
    await advance(30_000);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);                   // no stale retry
    expect(await savedMarkers()).toEqual(['game1']);

    resolveNew();
    await settle();
    expect(await savedMarkers()).toEqual([]);
  });

  it('a delete during the flush load is not followed by a stale save (bug-440)', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied()).mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await SyncService.saveGame(UID, game);
    await settle();
    expect(await savedMarkers()).toEqual(['game1']);

    let release!: (g: Game[]) => void;
    const held = new Promise<Game[]>(res => { release = res; });
    const spy = jest.spyOn(StorageService, 'loadGamesForWrite').mockImplementationOnce(() => held);
    await advance(30_000);                                                  // flush parks on loadGamesForWrite

    await SyncService.deleteGame(UID, 'game1');
    await settle();
    release([game]);                                                        // stale snapshot
    await settle();

    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
    expect((await StorageService.loadPendingMutations()).deletes).toEqual([]);
    spy.mockRestore();
  });

  it('a delete then a save during the flush load keep the new save protected (bug-440)', async () => {
    let resolveS!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockRejectedValueOnce(denied())
      .mockReturnValueOnce(new Promise<void>(res => { resolveS = res; }))
      .mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await SyncService.saveGame(UID, game);
    await settle();

    let release!: (g: Game[]) => void;
    const held = new Promise<Game[]>(res => { release = res; });
    const spy = jest.spyOn(StorageService, 'loadGamesForWrite').mockImplementationOnce(() => held);
    await advance(30_000);

    await SyncService.deleteGame(UID, 'game1');
    await SyncService.saveGame(UID, { ...game, name: 'Back' } as Game);     // held
    await settle();
    release([]);                                                            // stale, game-free snapshot
    await settle();

    expect(await savedMarkers()).toEqual(['game1']);
    resolveS();
    await settle();
    expect(await savedMarkers()).toEqual([]);
    spy.mockRestore();
  });

  it('a plain save during the flush load still flushes and both refs release (bug-440 guard)', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied()).mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await SyncService.saveGame(UID, game);
    await settle();

    let release!: (g: Game[]) => void;
    const held = new Promise<Game[]>(res => { release = res; });
    const spy = jest.spyOn(StorageService, 'loadGamesForWrite').mockImplementationOnce(() => held);
    await advance(30_000);

    await SyncService.saveGame(UID, game);
    await settle();
    release([game]);
    await settle();

    expect(saveGameToFirestore).toHaveBeenCalledTimes(3);
    expect(await savedMarkers()).toEqual([]);
    spy.mockRestore();
  });

  it('two overlapping saves both release on their own acks', async () => {
    let resolve1!: () => void;
    let resolve2!: () => void;
    (saveGameToFirestore as jest.Mock)
      .mockReturnValueOnce(new Promise<void>(res => { resolve1 = res; }))
      .mockReturnValueOnce(new Promise<void>(res => { resolve2 = res; }));
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);
    await SyncService.saveGame(UID, { ...game, name: 'Edited' } as Game);
    await settle();

    resolve1();
    await settle();
    expect(await savedMarkers()).toEqual(['game1']);

    resolve2();
    await settle();
    expect(await savedMarkers()).toEqual([]);
  });

  it('a share delete rejected after sign-out is not carried into the next account', async () => {
    let rejectShare!: (e: unknown) => void;
    (deleteSharedGame as jest.Mock).mockReturnValueOnce(new Promise<void>((_, rej) => { rejectShare = rej; }));
    await StorageService.saveGames([makeGame([{ id: 'A', name: 'Alice' }])]);

    await SyncService.deleteGame(UID, 'game1', 'share1');
    await settle();
    SyncService.clearPendingMutations();   // sign-out while the share delete is in flight
    await StorageService.clearAll();
    rejectShare(denied());
    await settle();

    await SyncService.loadGames('user2', () => {});
    await advance(600_000);
    expect(deleteSharedGame).toHaveBeenCalledTimes(1);
  });

  it('clearPendingMutations cancels a scheduled retry', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValue(denied());
    await SyncService.saveGame(UID, makeGame([{ id: 'A', name: 'Alice' }]));
    await settle();

    SyncService.clearPendingMutations();
    await advance(600_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
  });

  it('a delete that supersedes a queued rejected save sends one delete while it is in flight', async () => {
    let resolveDelete!: () => void;
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied());
    (deleteGameFromFirestore as jest.Mock).mockReturnValueOnce(new Promise<void>(res => { resolveDelete = res; }));

    await SyncService.saveGame(UID, makeGame([{ id: 'A', name: 'Alice' }]));
    await settle();                                // save rejected → queued, timer armed
    await SyncService.deleteGame(UID, 'game1');    // live delete held in flight
    await settle();

    await advance(30_000);
    expect(deleteGameFromFirestore).toHaveBeenCalledTimes(1);

    resolveDelete();
    await settle();
    expect((await StorageService.loadPendingMutations()).deletes).toEqual([]);
  });

  it('a save that supersedes a queued rejected delete keeps protection until its own ack', async () => {
    let resolveSave!: () => void;
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await StorageService.saveGames([game]);
    (deleteGameFromFirestore as jest.Mock).mockRejectedValueOnce(denied());
    (saveGameToFirestore as jest.Mock).mockReturnValueOnce(new Promise<void>(res => { resolveSave = res; }));

    await SyncService.deleteGame(UID, 'game1');    // rejected → queued, timer armed
    await settle();
    await SyncService.saveGame(UID, game);         // live save held in flight
    await settle();

    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
    expect(await savedMarkers()).toEqual(['game1']);

    resolveSave();
    await settle();
    expect(await savedMarkers()).toEqual([]);
  });

  it('a timer that fires after a reconnect drained the outbox does not bump the backoff', async () => {
    (saveGameToFirestore as jest.Mock)
      .mockRejectedValueOnce(denied())     // 1: live save rejected → timer armed at 30s
      .mockResolvedValueOnce(undefined)    // 2: reconnect flush acks → backoff reset
      .mockRejectedValueOnce(denied())     // 3: next live save rejected
      .mockResolvedValue(undefined);       // 4: its retry
    const game = makeGame([{ id: 'A', name: 'Alice' }]);

    await SyncService.saveGame(UID, game);
    await settle();
    await SyncService.loadGames(UID, () => {});   // GameContext reconnect re-sync
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);

    await advance(30_000);                         // stale timer fires on an empty outbox
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);

    await SyncService.saveGame(UID, game);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(3);
    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(4);   // 30s, not 2m
  });
});

describe('onRemoteSettled', () => {
  it('fires once after a successful merge', async () => {
    const settled = jest.fn();
    await SyncService.loadGames(UID, () => {}, undefined, settled);
    await flush();
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('fires once after an offline error', async () => {
    (fetchGamesFromFirestore as jest.Mock).mockRejectedValue(new Error('offline'));
    (isFirestoreOfflineError as jest.Mock).mockReturnValueOnce(true);
    const settled = jest.fn();
    await SyncService.loadGames(UID, () => {}, undefined, settled);
    await flush();
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('fires once after any other error', async () => {
    (fetchGamesFromFirestore as jest.Mock).mockRejectedValue(new Error('permission-denied'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const settled = jest.fn();
    await SyncService.loadGames(UID, () => {}, undefined, settled);
    await flush();
    expect(settled).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('does not fire when aborted', async () => {
    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(
      new Promise<Game[]>(res => { resolveFetch = res; }),
    );
    const controller = new AbortController();
    const settled = jest.fn();
    await SyncService.loadGames(UID, () => {}, controller.signal, settled);
    controller.abort();
    resolveFetch([]);
    await flush();
    expect(settled).not.toHaveBeenCalled();
  });

  it('is not called when signed out', async () => {
    const settled = jest.fn();
    await SyncService.loadGames(null, () => {}, undefined, settled);
    await flush();
    expect(settled).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Ultra review 1.1: a failed games read used to look like an empty list, and every
// read-modify-write then saved from it, erasing every other local game. Writers now
// read through StorageService.loadGamesForWrite and fail instead; start-up still loads.
// ---------------------------------------------------------------------------
describe('a failed games read never overwrites storage (bug 1.1)', () => {
  const GAMES_KEY = '@cashcage:games';
  const getItem = AsyncStorage.getItem as jest.Mock;
  let realGetItem: ((key: string) => Promise<string | null>) | undefined;

  const seed = async () => {
    const g1 = { ...makeGame([{ id: 'A', name: 'Alice' }]), id: 'g1' } as Game;
    const g2 = { ...makeGame([{ id: 'B', name: 'Bob' }]), id: 'g2', status: 'completed' } as Game;
    await StorageService.saveGames([g1, g2]);
    return AsyncStorage.getItem(GAMES_KEY);
  };
  const failGamesReads = () => {
    realGetItem = getItem.getMockImplementation();
    getItem.mockImplementation((key: string) =>
      key === GAMES_KEY ? Promise.reject(new Error('io')) : realGetItem!(key),
    );
  };
  const restoreReads = () => {
    if (realGetItem) getItem.mockImplementation(realGetItem);
    realGetItem = undefined;
  };
  afterEach(restoreReads);

  it('saveGame rejects and leaves the stored games untouched', async () => {
    const before = await seed();
    failGamesReads();
    const g3 = { ...makeGame([{ id: 'C', name: 'Cat' }]), id: 'g3' } as Game;
    await expect(SyncService.saveGame(null, g3)).rejects.toThrow('io');
    restoreReads();
    expect(await AsyncStorage.getItem(GAMES_KEY)).toBe(before);
  });

  it('deleteGame rejects and leaves the stored games untouched', async () => {
    const before = await seed();
    failGamesReads();
    await expect(SyncService.deleteGame(null, 'g1')).rejects.toThrow('io');
    restoreReads();
    expect(await AsyncStorage.getItem(GAMES_KEY)).toBe(before);
  });

  it('stampCurrencyForChange rejects and leaves the stored games untouched', async () => {
    const before = await seed();
    failGamesReads();
    await expect(SyncService.stampCurrencyForChange(null, 'USD', 'EUR')).rejects.toThrow('io');
    restoreReads();
    expect(await AsyncStorage.getItem(GAMES_KEY)).toBe(before);
  });

  it('start-up loads [] and writes nothing', async () => {
    const before = await seed();
    failGamesReads();
    await expect(SyncService.loadGames(null)).resolves.toEqual([]);
    restoreReads();
    expect(await AsyncStorage.getItem(GAMES_KEY)).toBe(before);
  });

  it('the outbox flush and background merge keep the pending marker and the stored games', async () => {
    await seed();
    // An un-acked edit to g1, then process death: the durable marker survives.
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    const edited = { ...makeGame([{ id: 'A', name: 'Alice' }, { id: 'D', name: 'Dee' }]), id: 'g1' } as Game;
    await SyncService.saveGame(UID, edited);
    const before = await AsyncStorage.getItem(GAMES_KEY);
    SyncService.clearPendingMutations();
    (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([]);

    failGamesReads();
    await SyncService.loadGames(UID);
    await flush();
    restoreReads();

    const markers = JSON.parse((await AsyncStorage.getItem('@cashcage:pendingMutations')) as string);
    expect(markers.saves).toContain('g1');
    expect(await AsyncStorage.getItem(GAMES_KEY)).toBe(before);
  });
});

// Final review of the 1.1 fix: flushOutbox drains outboxIds BEFORE its games read. When
// that read throws, the drained save ids must go back in the outbox with a retry
// scheduled; otherwise the game keeps its marker (shielded from remote updates) but is
// never pushed again this session.
describe('a failed games read during an outbox flush keeps the retry (bug 1.1, final review)', () => {
  const denied = () => Object.assign(new Error('denied'), { code: 'permission-denied' });
  const settle = async () => {
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(0);
  };
  const advance = async (ms: number) => {
    await jest.advanceTimersByTimeAsync(ms);
    await settle();
  };

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    SyncService.clearPendingMutations();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('re-queues the save and pushes it on the next retry once the read recovers', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied()).mockResolvedValue(undefined);
    const game = makeGame([{ id: 'A', name: 'Alice' }]);
    await SyncService.saveGame(UID, game);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);

    // The 30 s retry's games read fails once.
    jest.spyOn(StorageService, 'loadGamesForWrite').mockRejectedValueOnce(new Error('io'));
    await advance(30_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);

    // The read has recovered; the next backoff step (120 s) must send the game.
    await advance(120_000);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);
    expect((await StorageService.loadPendingMutations()).saves).toEqual([]);
  });
});

describe('serverKnown flag (bug-772)', () => {
  it('isServerKnown is true for syncedAt, true for serverKnown, false for neither', () => {
    const base = { ...makeGame([]), syncedAt: undefined } as Game;
    expect(isServerKnown({ ...base, syncedAt: new Date() })).toBe(true);
    expect(isServerKnown({ ...base, serverKnown: true })).toBe(true);
    expect(isServerKnown(base)).toBe(false);
  });

  it('syncedAt survives a local edit', async () => {
    const game = makeGame([]);
    await StorageService.saveGames([game]);
    await SyncService.saveGame(UID, { ...game, name: 'Renamed' });
    const [stored] = await StorageService.loadGames();
    expect(stored.name).toBe('Renamed');
    expect(stored.syncedAt).toBeDefined();
  });

  it('serverKnown survives a local edit', async () => {
    const game = { ...makeGame([]), syncedAt: undefined, serverKnown: true } as Game;
    await StorageService.saveGames([game]);
    await SyncService.saveGame(UID, { ...game, name: 'Renamed' });
    const [stored] = await StorageService.loadGames();
    expect(stored.name).toBe('Renamed');
    expect(stored.serverKnown).toBe(true);
  });
});

describe('bug-772: an acknowledged save marks serverKnown', () => {
  const denied = () => Object.assign(new Error('denied'), { code: 'permission-denied' });
  const settle = async () => {
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(0);
  };
  const unsynced = () => ({ ...makeGame([{ id: 'A', name: 'Alice' }]), syncedAt: undefined }) as Game;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    SyncService.clearPendingMutations();
    jest.useRealTimers();
  });

  it('saveGame ack marks serverKnown', async () => {
    await SyncService.saveGame(UID, unsynced());
    await settle();
    const [stored] = await StorageService.loadGames();
    expect(stored.serverKnown).toBe(true);
    expect((await StorageService.loadPendingMutations()).saves).toEqual([]);
  });

  it('rejected save does not mark serverKnown', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied());
    await SyncService.saveGame(UID, unsynced());
    await settle();
    const [stored] = await StorageService.loadGames();
    expect(stored.serverKnown).toBeUndefined();
  });

  it('stale ack does not mark serverKnown or re-add a deleted game', async () => {
    let resolveHeld!: () => void;
    (saveGameToFirestore as jest.Mock).mockReturnValueOnce(new Promise<void>(res => { resolveHeld = res; }));
    const g = unsynced();
    await SyncService.saveGame(UID, g);
    await settle();
    await SyncService.deleteGame(UID, g.id);
    await settle();
    resolveHeld();
    await settle();
    expect(await StorageService.loadGames()).toEqual([]);
  });

  it('outbox retry ack marks serverKnown', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValueOnce(denied()).mockResolvedValue(undefined);
    await SyncService.saveGame(UID, unsynced());
    await settle();
    let [stored] = await StorageService.loadGames();
    expect(stored.serverKnown).toBeUndefined();

    await jest.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(2);
    [stored] = await StorageService.loadGames();
    expect(stored.serverKnown).toBe(true);
  });

  it('writeGamesLocked ack marks serverKnown', async () => {
    await StorageService.saveGames([unsynced()]);
    const written = await SyncService.stampCurrencyForChange(UID, 'USD', 'EUR');
    expect(written).toHaveLength(1);
    await settle();
    const [stored] = await StorageService.loadGames();
    expect(stored.currency).toBe('EUR');
    expect(stored.serverKnown).toBe(true);
  });
});

describe('bug-772: games absent from Firestore', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(0);
  };
  const serverKnownGame = (id: string) => ({ ...makeGame([{ id: 'A', name: 'Alice' }]), id }) as Game;
  const neverUploaded = (id: string) => ({ ...serverKnownGame(id), syncedAt: undefined }) as Game;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    SyncService.clearPendingMutations();
    jest.useRealTimers();
  });

  it('reproduces bug-772: a server-known local game absent from Firestore is dropped', async () => {
    const g = serverKnownGame('g1');
    await StorageService.saveGames([g]);
    await StorageService.saveGamesOwner(UID);
    const delivered: Game[][] = [];
    await SyncService.loadGames(UID, merged => { delivered.push(merged); });
    await settle();
    expect(await StorageService.loadGames()).toEqual([]);
    expect(delivered[delivered.length - 1]).toEqual([]);
    expect(saveGameToFirestore).not.toHaveBeenCalled();
  });

  it('a never-uploaded local game is uploaded', async () => {
    const g = neverUploaded('g1');
    await StorageService.saveGames([g]);
    await StorageService.saveGamesOwner(UID);
    await SyncService.loadGames(UID);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
    expect((saveGameToFirestore as jest.Mock).mock.calls[0][1].id).toBe('g1');
    const [stored] = await StorageService.loadGames();
    expect(stored.serverKnown).toBe(true);
    expect((await StorageService.loadPendingMutations()).saves).toEqual([]);
  });

  it('a rejected upload stays queued and persisted', async () => {
    (saveGameToFirestore as jest.Mock).mockRejectedValue(
      Object.assign(new Error('denied'), { code: 'permission-denied' }),
    );
    await StorageService.saveGames([neverUploaded('g1')]);
    await StorageService.saveGamesOwner(UID);
    await SyncService.loadGames(UID);
    await settle();
    expect((await StorageService.loadPendingMutations()).saves).toContain('g1');
  });

  it('the open game deleted elsewhere is kept and re-uploaded', async () => {
    await StorageService.saveGames([serverKnownGame('g1')]);
    await StorageService.saveGamesOwner(UID);
    await StorageService.saveActiveGameId('g1');
    await SyncService.loadGames(UID);
    await settle();
    const stored = await StorageService.loadGames();
    expect(stored.map(g => g.id)).toEqual(['g1']);
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
  });

  it('owner mismatch neither drops nor uploads', async () => {
    await StorageService.saveGames([serverKnownGame('a'), neverUploaded('b')]);
    await StorageService.saveGamesOwner('other');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await SyncService.loadGames(UID);
    await settle();
    expect((await StorageService.loadGames()).map(g => g.id).sort()).toEqual(['a', 'b']);
    expect(saveGameToFirestore).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'SyncService: stored games belong to another account; skipping device-only reconcile',
    );
    warn.mockRestore();
  });

  it('unstamped list is adopted and reconciled in one merge', async () => {
    await StorageService.saveGames([serverKnownGame('a')]);
    expect(await StorageService.loadGamesOwner()).toBeNull();
    await SyncService.loadGames(UID);
    await settle();
    expect(await StorageService.loadGamesOwner()).toBe(UID);
    expect(await StorageService.loadGames()).toEqual([]);
  });

  it('a rejected fetch drops nothing', async () => {
    await StorageService.saveGames([serverKnownGame('a')]);
    (fetchGamesFromFirestore as jest.Mock).mockRejectedValue(new Error('offline'));
    (isFirestoreOfflineError as jest.Mock).mockReturnValueOnce(true);
    await SyncService.loadGames(UID);
    await settle();
    expect((await StorageService.loadGames()).map(g => g.id)).toEqual(['a']);
    expect(await StorageService.loadGamesOwner()).toBeNull();
  });

  it('a game present in Firestore is untouched', async () => {
    const g = serverKnownGame('g1');
    await StorageService.saveGames([g]);
    await StorageService.saveGamesOwner(UID);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([g]);
    const delivered: Game[][] = [];
    await SyncService.loadGames(UID, merged => { delivered.push(merged); });
    await settle();
    expect((await StorageService.loadGames()).map(x => x.id)).toEqual(['g1']);
    expect(delivered[delivered.length - 1].map(x => x.id)).toEqual(['g1']);
    expect(saveGameToFirestore).not.toHaveBeenCalled();
  });
});

describe('bug-772: unsavedGameCount', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(0);
  };
  const neverUploaded = (id: string) =>
    ({ ...makeGame([{ id: 'A', name: 'Alice' }]), id, syncedAt: undefined, serverKnown: undefined }) as Game;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    SyncService.clearPendingMutations();
    jest.useRealTimers();
  });

  it('counts a never-uploaded game that has no marker', () => {
    expect(SyncService.unsavedGameCount([neverUploaded('g1')])).toBe(1);
  });

  it('does not count a server-known game', () => {
    const synced = { ...neverUploaded('g1'), syncedAt: new Date(123) } as Game;
    const acked = { ...neverUploaded('g2'), serverKnown: true } as Game;
    expect(SyncService.unsavedGameCount([synced, acked])).toBe(0);
  });

  it('counts a game that is both marked and never uploaded once', async () => {
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    const g = neverUploaded('g1');
    await StorageService.saveGames([g]);
    await SyncService.saveGame(UID, g);
    await settle();
    expect(SyncService.unsavedGameCount([g])).toBe(1);
  });

  it('counts a pending delete for an id that is not in games', async () => {
    (deleteGameFromFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.deleteGame(UID, 'gone');
    await settle();
    expect(SyncService.unsavedGameCount([])).toBe(1);
  });

  it('is 0 for the same game after its save is acknowledged', async () => {
    const g = neverUploaded('g1');
    await StorageService.saveGames([g]);
    expect(SyncService.unsavedGameCount([g])).toBe(1);
    await SyncService.saveGame(UID, g);
    await settle();
    const reloaded = await StorageService.loadGames();
    expect(SyncService.unsavedGameCount(reloaded)).toBe(0);
    expect((await StorageService.loadPendingMutations()).saves).toEqual([]);
  });
});

describe('bug-772 final review fixes', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(0);
  };
  const serverKnownGame = (id: string) => ({ ...makeGame([{ id: 'A', name: 'Alice' }]), id }) as Game;
  const neverUploaded = (id: string) => ({ ...serverKnownGame(id), syncedAt: undefined }) as Game;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    SyncService.clearPendingMutations();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  // F1
  it('loadUnsavedGameCount counts from storage, not from a stale in-memory copy', async () => {
    const stale = neverUploaded('g1'); // what React state still holds
    await StorageService.saveGames([{ ...stale, serverKnown: true } as Game]); // what the ack stamped
    expect(SyncService.unsavedGameCount([stale])).toBe(1);
    await expect(SyncService.loadUnsavedGameCount([stale])).resolves.toBe(0);
  });

  it('loadUnsavedGameCount falls back to the in-memory count when the read fails', async () => {
    jest.spyOn(StorageService, 'loadGamesForWrite').mockRejectedValue(new Error('boom'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(SyncService.loadUnsavedGameCount([neverUploaded('g1')])).resolves.toBe(1);
  });

  // F2
  it('a skipped upload (listsRepaired) is not an ack: no serverKnown, and the next merge keeps the game', async () => {
    const g = { ...neverUploaded('g1'), listsRepaired: true } as Game;
    await StorageService.saveGames([g]);
    await StorageService.saveGamesOwner(UID);
    await SyncService.saveGame(UID, g);
    await settle();
    const [stored] = await StorageService.loadGames();
    expect(stored.serverKnown).toBeUndefined();
    expect((await StorageService.loadPendingMutations()).saves).toEqual([]);

    await SyncService.loadGames(UID);
    await settle();
    expect((await StorageService.loadGames()).map(x => x.id)).toEqual(['g1']);
  });

  // F3
  it('an abort while the owner read is pending stamps no owner and queues nothing', async () => {
    await StorageService.saveGames([neverUploaded('g1')]);
    const controller = new AbortController();
    const realOwner = StorageService.loadGamesOwner.bind(StorageService);
    let releaseOwner!: () => void;
    jest.spyOn(StorageService, 'loadGamesOwner').mockImplementation(async () => {
      await new Promise<void>(res => { releaseOwner = res; });
      return realOwner();
    });
    await SyncService.loadGames(UID, undefined, controller.signal);
    await settle();
    controller.abort();
    releaseOwner();
    await settle();
    expect(await AsyncStorage.getItem('@cashcage:gamesOwner')).toBeNull();
    expect((await StorageService.loadPendingMutations()).saves).toEqual([]);
    expect(saveGameToFirestore).not.toHaveBeenCalled();
  });

  it('an abort while the active-game read is pending queues and uploads nothing', async () => {
    await StorageService.saveGames([neverUploaded('g1')]);
    await StorageService.saveGamesOwner(UID);
    const controller = new AbortController();
    const realActive = StorageService.loadActiveGameId.bind(StorageService);
    let releaseActive!: () => void;
    jest.spyOn(StorageService, 'loadActiveGameId').mockImplementation(async () => {
      await new Promise<void>(res => { releaseActive = res; });
      return realActive();
    });
    await SyncService.loadGames(UID, undefined, controller.signal);
    await settle();
    controller.abort();
    releaseActive();
    await settle();
    expect((await StorageService.loadPendingMutations()).saves).not.toContain('g1');
    expect(saveGameToFirestore).not.toHaveBeenCalled();
  });

  // F4
  it('an owner read error neither drops, uploads nor re-stamps', async () => {
    await StorageService.saveGames([serverKnownGame('a'), neverUploaded('b')]);
    await StorageService.saveGamesOwner('other');
    jest.spyOn(StorageService, 'loadGamesOwner').mockRejectedValue(new Error('boom'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await SyncService.loadGames(UID);
    await settle();
    expect((await StorageService.loadGames()).map(g => g.id).sort()).toEqual(['a', 'b']);
    expect(saveGameToFirestore).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem('@cashcage:gamesOwner')).toBe('other');
  });

  it('a failed owner stamp neither drops nor queues anything', async () => {
    await StorageService.saveGames([serverKnownGame('a'), neverUploaded('b')]);
    jest.spyOn(StorageService, 'saveGamesOwner').mockRejectedValue(new Error('full'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await SyncService.loadGames(UID);
    await settle();
    expect((await StorageService.loadGames()).map(g => g.id).sort()).toEqual(['a', 'b']);
    expect(saveGameToFirestore).not.toHaveBeenCalled();
    expect((await StorageService.loadPendingMutations()).saves).toEqual([]);
  });

  // F5
  it('the last-opened game is dropped when it is completed', async () => {
    await StorageService.saveGames([{ ...serverKnownGame('g1'), status: 'completed' } as Game]);
    await StorageService.saveGamesOwner(UID);
    await StorageService.saveActiveGameId('g1');
    await SyncService.loadGames(UID);
    await settle();
    expect(await StorageService.loadGames()).toEqual([]);
    expect(saveGameToFirestore).not.toHaveBeenCalled();
  });

  // F6
  it('an ack on a game that already has syncedAt does not rewrite the games list', async () => {
    const g = serverKnownGame('g1');
    await StorageService.saveGames([g]);
    const saveSpy = jest.spyOn(StorageService, 'saveGames');
    await SyncService.saveGame(UID, g);
    await settle();
    expect(saveGameToFirestore).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenCalledTimes(1); // saveGame's own local write only, no ack stamp
  });

  // F7
  it('logs a count (no ids) when it drops games', async () => {
    await StorageService.saveGames([serverKnownGame('secret-id')]);
    await StorageService.saveGamesOwner(UID);
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});
    await SyncService.loadGames(UID);
    await settle();
    expect(info).toHaveBeenCalledWith('SyncService: dropped 1 local game(s) the server no longer has');
  });
});
