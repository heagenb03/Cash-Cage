import AsyncStorage from '@react-native-async-storage/async-storage';

// Only Firestore is mocked. loadGames, the merge, unionRecoverablePlayerFields and the
// pending-marker store are the real ones, so the sync-risk tests prove something.
jest.mock('@/services/firebaseService', () => ({
  saveGameToFirestore: jest.fn(() => Promise.resolve()),
  deleteGameFromFirestore: jest.fn(() => Promise.resolve()),
  fetchGamesFromFirestore: jest.fn(() => Promise.resolve([])),
  isFirestoreOfflineError: jest.fn(() => false),
}));
jest.mock('@/services/sharedGameService', () => ({
  deleteSharedGame: jest.fn(() => Promise.resolve()),
}));

import { Game, Player } from '@/types/game';
import { SyncService, withStorageLock } from '@/services/syncService';
import { StorageService } from '@/services/storageService';
import {
  fetchGamesFromFirestore,
  saveGameToFirestore,
  deleteGameFromFirestore,
  isFirestoreOfflineError,
} from '@/services/firebaseService';

const UID = 'user1';
const T1 = new Date('2026-07-01T00:00:00Z');
const T2 = new Date('2026-07-02T00:00:00Z');
const LIVE = new Set(['sp_live']);

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise(res => setTimeout(res, 0));
  }
};

function game(id: string, extra: Partial<Game> = {}, players?: Player[]): Game {
  return {
    id,
    name: id,
    date: new Date('2026-07-01T00:00:00Z'),
    status: 'completed',
    players: players ?? [{ id: 'A', name: 'Alice' }],
    transactions: [],
    createdAt: new Date('2026-07-01T00:00:00Z'),
    syncedAt: T1,
    ...extra,
  } as Game;
}

const stored = async (id: string) => (await StorageService.loadGames()).find(g => g.id === id)!;
const entry = async (id: string, pid = 'A') => (await stored(id)).players.find(p => p.id === pid)!;
const pendingSaves = async () => (await StorageService.loadPendingMutations()).saves;
const pushedIds = () => (saveGameToFirestore as jest.Mock).mock.calls.map(c => (c[1] as Game).id);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(res => { resolve = res; });
  return { promise, resolve };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  SyncService.clearPendingMutations();
  (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([]);
  (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);
  (deleteGameFromFirestore as jest.Mock).mockResolvedValue(undefined);
  (isFirestoreOfflineError as jest.Mock).mockReturnValue(false);
});

describe('SyncService.linkEntries', () => {
  it('links an unlinked and an orphaned entry, recording previous values', async () => {
    await StorageService.saveGames([
      game('g1'),
      game('g2', {}, [{ id: 'A', name: 'Alice', savedPlayerId: 'sp_dead' }]),
    ]);
    const receipt = await SyncService.linkEntries(
      UID, 'sp_new',
      [{ gameId: 'g1', playerId: 'A' }, { gameId: 'g2', playerId: 'A' }],
      LIVE,
    );
    expect((await entry('g1')).savedPlayerId).toBe('sp_new');
    expect((await entry('g2')).savedPlayerId).toBe('sp_new');
    expect(receipt.savedPlayerId).toBe('sp_new');
    expect(receipt.changed).toEqual([
      { ref: { gameId: 'g1', playerId: 'A' }, previous: undefined },
      { ref: { gameId: 'g2', playerId: 'A' }, previous: 'sp_dead' },
    ]);
    expect(receipt.games.map(g => g.id).sort()).toEqual(['g1', 'g2']);
    await flush();
    expect(pushedIds().sort()).toEqual(['g1', 'g2']);
  });

  it('skips living-linked, active and missing entries', async () => {
    await StorageService.saveGames([
      game('live', {}, [{ id: 'A', name: 'Alice', savedPlayerId: 'sp_live' }]),
      game('act', { status: 'active' }),
    ]);
    const receipt = await SyncService.linkEntries(
      UID, 'sp_new',
      ['live', 'act', 'gone'].map(gameId => ({ gameId, playerId: 'A' })),
      LIVE,
    );
    expect(receipt.changed).toEqual([]);
    expect(receipt.games).toEqual([]);
    await flush();
    expect(saveGameToFirestore).not.toHaveBeenCalled();
    expect((await entry('live')).savedPlayerId).toBe('sp_live');
    expect((await entry('act')).savedPlayerId).toBeUndefined();
  });

  it('skips a game whose delete is queued, and does not re-create it in Firestore', async () => {
    await StorageService.saveGames([game('a'), game('del')]);
    // Hold the storage lock so the link and the delete queue behind it, link first.
    // deleteGame marks pendingDeletes synchronously, before the link's pick runs, while
    // the 'del' row is still in storage.
    const gate = deferred();
    const held = withStorageLock(() => gate.promise);
    const linkP = SyncService.linkEntries(
      UID, 'sp_new', ['a', 'del'].map(gameId => ({ gameId, playerId: 'A' })), LIVE,
    );
    const deleteP = SyncService.deleteGame(UID, 'del');
    gate.resolve();
    await held;
    const receipt = await linkP;
    await deleteP;
    await flush();
    expect(receipt.changed.map(c => c.ref.gameId)).toEqual(['a']);
    expect(receipt.games.map(g => g.id)).toEqual(['a']);
    expect(pushedIds()).toEqual(['a']);
    expect(deleteGameFromFirestore).toHaveBeenCalledWith(UID, 'del');
    expect((await StorageService.loadGames()).map(g => g.id)).toEqual(['a']);
  });

  it('with livingIds null, an orphaned entry is not written', async () => {
    await StorageService.saveGames([game('g', {}, [{ id: 'A', name: 'Alice', savedPlayerId: 'sp_dead' }])]);
    const receipt = await SyncService.linkEntries(UID, 'sp_new', [{ gameId: 'g', playerId: 'A' }], null);
    expect(receipt.changed).toEqual([]);
    expect((await entry('g')).savedPlayerId).toBe('sp_dead');
  });

  it('a second call with the same refs changes and pushes nothing', async () => {
    await StorageService.saveGames([game('g')]);
    const refs = [{ gameId: 'g', playerId: 'A' }];
    await SyncService.linkEntries(UID, 'sp_new', refs, LIVE);
    await flush();
    (saveGameToFirestore as jest.Mock).mockClear();
    const second = await SyncService.linkEntries(UID, 'sp_new', refs, new Set(['sp_live', 'sp_new']));
    expect(second.changed).toEqual([]);
    await flush();
    expect(saveGameToFirestore).not.toHaveBeenCalled();
  });

  it('two refs into one game push that game once', async () => {
    await StorageService.saveGames([game('g', {}, [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }])]);
    const receipt = await SyncService.linkEntries(
      UID, 'sp_new', [{ gameId: 'g', playerId: 'A' }, { gameId: 'g', playerId: 'B' }], LIVE,
    );
    expect(receipt.changed).toHaveLength(2);
    await flush();
    expect(pushedIds()).toEqual(['g']);
  });

  it('leaves everything but savedPlayerId untouched', async () => {
    const before = game('g', {}, [{
      id: 'A', name: 'Alice',
      methods: { venmo: '@alice' } as any, defaultMethod: 'venmo' as any,
    } as Player]);
    await StorageService.saveGames([before]);
    await SyncService.linkEntries(UID, 'sp_new', [{ gameId: 'g', playerId: 'A' }], LIVE);
    const after = await stored('g');
    const { savedPlayerId, ...rest } = after.players[0];
    expect(savedPlayerId).toBe('sp_new');
    expect(rest).toEqual(before.players[0]);
    expect(after.transactions).toEqual(before.transactions);
    expect(after.name).toBe(before.name);
  });

  it('a failed Firestore push requeues the marker', async () => {
    await StorageService.saveGames([game('g')]);
    (isFirestoreOfflineError as jest.Mock).mockReturnValue(true);
    (saveGameToFirestore as jest.Mock).mockRejectedValue(Object.assign(new Error('offline'), { code: 'unavailable' }));
    await SyncService.linkEntries(UID, 'sp_new', [{ gameId: 'g', playerId: 'A' }], LIVE);
    await flush();
    expect((await entry('g')).savedPlayerId).toBe('sp_new');
    expect(await pendingSaves()).toEqual(['g']);
  });

  it('signed out: writes locally, pushes nothing', async () => {
    await StorageService.saveGames([game('g')]);
    const receipt = await SyncService.linkEntries(null, 'sp_new', [{ gameId: 'g', playerId: 'A' }], LIVE);
    expect(receipt.changed).toHaveLength(1);
    await flush();
    expect(saveGameToFirestore).not.toHaveBeenCalled();
  });
});

describe('SyncService.undoLink', () => {
  it('restores previous values exactly: removes the key, writes the orphan id back', async () => {
    await StorageService.saveGames([
      game('g1'),
      game('g2', {}, [{ id: 'A', name: 'Alice', savedPlayerId: 'sp_dead' }]),
    ]);
    const receipt = await SyncService.linkEntries(
      UID, 'sp_new', [{ gameId: 'g1', playerId: 'A' }, { gameId: 'g2', playerId: 'A' }], LIVE,
    );
    const written = await SyncService.undoLink(UID, receipt);
    expect(written.map(g => g.id).sort()).toEqual(['g1', 'g2']);
    expect('savedPlayerId' in (await entry('g1'))).toBe(false);
    expect((await entry('g2')).savedPlayerId).toBe('sp_dead');
  });

  it('skips an entry whose savedPlayerId changed after the link', async () => {
    await StorageService.saveGames([game('g1'), game('g2')]);
    const receipt = await SyncService.linkEntries(
      UID, 'sp_new', [{ gameId: 'g1', playerId: 'A' }, { gameId: 'g2', playerId: 'A' }], LIVE,
    );
    const g1 = await stored('g1');
    await SyncService.saveGame(UID, { ...g1, players: [{ ...g1.players[0], savedPlayerId: 'sp_other' }] });
    await flush();
    const written = await SyncService.undoLink(UID, receipt);
    expect(written.map(g => g.id)).toEqual(['g2']);
    expect((await entry('g1')).savedPlayerId).toBe('sp_other');
    expect('savedPlayerId' in (await entry('g2'))).toBe(false);
  });
});

describe('link/undo sync risks (real loadGames merge and pending markers)', () => {
  const linkedRemote = (extra: Partial<Game> = {}) =>
    game('g', extra, [{ id: 'A', name: 'Alice', savedPlayerId: 'sp_new' }]);
  const refs = [{ gameId: 'g', playerId: 'A' }];

  async function linkThenUndoWithPendingPush() {
    await StorageService.saveGames([game('g')]);
    const receipt = await SyncService.linkEntries(UID, 'sp_new', refs, LIVE);
    await flush(); // link push resolved, marker released
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.undoLink(UID, receipt);
    return receipt;
  }

  it('risk 1: undo in flight, remote still linked at the same syncedAt, stays unlinked', async () => {
    await linkThenUndoWithPendingPush();
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([linkedRemote({ syncedAt: T1 })]);
    await SyncService.loadGames(UID, () => {});
    await flush();
    expect('savedPlayerId' in (await entry('g'))).toBe(false);
  });

  it('risk 1b: undo in flight, remote linked copy is NEWER, stays unlinked', async () => {
    await linkThenUndoWithPendingPush();
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([linkedRemote({ syncedAt: T2 })]);
    await SyncService.loadGames(UID, () => {});
    await flush();
    expect('savedPlayerId' in (await entry('g'))).toBe(false);
  });

  it('risk 2: after the undo push lands, a later merge against a newer unlinked remote stays unlinked', async () => {
    await StorageService.saveGames([game('g')]);
    const receipt = await SyncService.linkEntries(UID, 'sp_new', refs, LIVE);
    await flush();
    await SyncService.undoLink(UID, receipt);
    await flush();
    expect(await pendingSaves()).toEqual([]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([game('g', { syncedAt: T2 })]);
    await SyncService.loadGames(UID, () => {});
    await flush();
    expect('savedPlayerId' in (await entry('g'))).toBe(false);
  });

  it('risk 3: second device holding the linked copy takes the newer undone remote', async () => {
    await StorageService.saveGames([linkedRemote({ syncedAt: T1 })]);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([game('g', { syncedAt: T2 })]);
    await SyncService.loadGames(UID, () => {});
    await flush();
    expect('savedPlayerId' in (await entry('g'))).toBe(false);
  });

  it('offline undo: link and undo both pending, acks in order, ends unlinked with markers released', async () => {
    await StorageService.saveGames([game('g')]);
    const linkAck = deferred();
    const undoAck = deferred();
    (saveGameToFirestore as jest.Mock)
      .mockReturnValueOnce(linkAck.promise)
      .mockReturnValueOnce(undoAck.promise);
    const receipt = await SyncService.linkEntries(UID, 'sp_new', refs, LIVE);
    await SyncService.undoLink(UID, receipt);
    expect(await pendingSaves()).toEqual(['g']);
    expect('savedPlayerId' in (await entry('g'))).toBe(false);

    linkAck.resolve();
    await flush();
    // The link's ack must not release the undo's marker.
    expect(await pendingSaves()).toEqual(['g']);
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([linkedRemote({ syncedAt: T2 })]);
    await SyncService.loadGames(UID, () => {});
    await flush();
    expect('savedPlayerId' in (await entry('g'))).toBe(false);

    undoAck.resolve();
    await flush();
    expect(await pendingSaves()).toEqual([]);
    expect('savedPlayerId' in (await entry('g'))).toBe(false);
  });
});
