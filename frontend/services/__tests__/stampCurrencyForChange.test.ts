import AsyncStorage from '@react-native-async-storage/async-storage';

// Same Firestore stubs as syncService.test.ts: nothing here touches a real Firebase.
jest.mock('@/services/firebaseService', () => ({
  saveGameToFirestore: jest.fn(() => Promise.resolve()),
  deleteGameFromFirestore: jest.fn(() => Promise.resolve()),
  fetchGamesFromFirestore: jest.fn(() => Promise.resolve([])),
  isFirestoreOfflineError: jest.fn(() => false),
}));
jest.mock('@/services/sharedGameService', () => ({
  deleteSharedGame: jest.fn(() => Promise.resolve()),
}));

import { Game } from '@/types/game';
import { SyncService, withStorageLock } from '@/services/syncService';
import { StorageService } from '@/services/storageService';
import {
  fetchGamesFromFirestore,
  saveGameToFirestore,
  deleteGameFromFirestore,
  isFirestoreOfflineError,
} from '@/services/firebaseService';

const UID = 'user1';

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise(res => setTimeout(res, 0));
  }
};

function game(id: string, extra: Partial<Game> = {}): Game {
  return {
    id,
    name: id,
    date: new Date('2026-07-01T00:00:00Z'),
    status: 'completed',
    players: [{ id: 'A', name: 'Alice' }],
    transactions: [],
    createdAt: new Date('2026-07-01T00:00:00Z'),
    syncedAt: new Date('2026-07-01T00:00:00Z'),
    ...extra,
  } as Game;
}

const savedIds = () => (saveGameToFirestore as jest.Mock).mock.calls.map(c => (c[1] as Game).id);

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  SyncService.clearPendingMutations();
  (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([]);
  (saveGameToFirestore as jest.Mock).mockResolvedValue(undefined);
  (deleteGameFromFirestore as jest.Mock).mockResolvedValue(undefined);
  (isFirestoreOfflineError as jest.Mock).mockReturnValue(false);
});

describe('SyncService.stampCurrencyForChange', () => {
  it('stamps only games with no currency and leaves stamped ones alone', async () => {
    await StorageService.saveGames([game('a'), game('b', { currency: 'EUR' }), game('c', { currency: '' as any })]);
    const stamped = await SyncService.stampCurrencyForChange(UID, 'USD', 'JPY');
    expect(stamped.map(g => g.id).sort()).toEqual(['a', 'c']);
    const byId = new Map((await StorageService.loadGames()).map(g => [g.id, g]));
    expect(byId.get('a')!.currency).toBe('USD');
    expect(byId.get('b')!.currency).toBe('EUR');
    expect(byId.get('c')!.currency).toBe('USD');
    await flush();
    expect(savedIds().sort()).toEqual(['a', 'c']);
  });

  it('stamps every stored game, including ones past index 10', async () => {
    await StorageService.saveGames(Array.from({ length: 14 }, (_, i) => game(`g${i}`)));
    const stamped = await SyncService.stampCurrencyForChange(UID, 'GBP', 'JPY');
    expect(stamped).toHaveLength(14);
    const stored = await StorageService.loadGames();
    expect(stored.every(g => g.currency === 'GBP')).toBe(true);
    expect(stored.find(g => g.id === 'g13')!.currency).toBe('GBP');
  });

  it('a failed (offline) Firestore write still leaves local storage stamped', async () => {
    await StorageService.saveGames([game('a')]);
    (isFirestoreOfflineError as jest.Mock).mockReturnValue(true);
    (saveGameToFirestore as jest.Mock).mockRejectedValue(Object.assign(new Error('offline'), { code: 'unavailable' }));
    await SyncService.stampCurrencyForChange(UID, 'USD', 'JPY');
    await flush();
    expect((await StorageService.loadGames())[0].currency).toBe('USD');
    // The marker is kept for the outbox, exactly as a rejected saveGame keeps it.
    expect((await StorageService.loadPendingMutations()).saves).toEqual(['a']);
  });

  it('stamps the FRESH stored copy, keeping an edit made after the caller looked', async () => {
    await StorageService.saveGames([game('a')]);
    // An edit lands in storage (e.g. a background merge or another write) after any
    // in-memory snapshot was taken. The stamp must not revert it.
    await SyncService.saveGame(UID, game('a', { name: 'Renamed', players: [{ id: 'A', name: 'Alice' }, { id: 'B', name: 'Bob' }] }));
    await flush();
    await SyncService.stampCurrencyForChange(UID, 'USD', 'JPY');
    const stored = (await StorageService.loadGames())[0];
    expect(stored.name).toBe('Renamed');
    expect(stored.players.map(p => p.id)).toEqual(['A', 'B']);
    expect(stored.currency).toBe('USD');
    await flush();
    const pushed = (saveGameToFirestore as jest.Mock).mock.calls.map(c => c[1] as Game);
    expect(pushed[pushed.length - 1]).toMatchObject({ id: 'a', name: 'Renamed', currency: 'USD' });
  });

  it('sets pending markers, so a newer unstamped remote cannot revert the stamp', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    await StorageService.saveGames([game('a', { syncedAt: T1 }), game('b', { syncedAt: T1 })]);
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {})); // in flight
    await SyncService.stampCurrencyForChange(UID, 'USD', 'JPY');
    expect((await StorageService.loadPendingMutations()).saves.sort()).toEqual(['a', 'b']);

    let resolveFetch!: (games: Game[]) => void;
    (fetchGamesFromFirestore as jest.Mock).mockReturnValue(new Promise<Game[]>(res => { resolveFetch = res; }));
    const delivered: Game[][] = [];
    await SyncService.loadGames(UID, merged => { delivered.push(merged); });
    resolveFetch([game('a', { syncedAt: T2 }), game('b', { syncedAt: T2 })]);
    await flush();

    const stored = await StorageService.loadGames();
    expect(stored.map(g => g.currency)).toEqual(['USD', 'USD']);
    expect(delivered[delivered.length - 1].map(g => g.currency)).toEqual(['USD', 'USD']);
  });

  it('releases the markers once Firestore confirms', async () => {
    await StorageService.saveGames([game('a')]);
    await SyncService.stampCurrencyForChange(UID, 'USD', 'JPY');
    await flush();
    expect((await StorageService.loadPendingMutations()).saves).toEqual([]);
  });

  it('skips a game whose delete is queued, and does not re-create it in Firestore', async () => {
    await StorageService.saveGames([game('a'), game('b')]);
    // Hold the storage lock so the stamp and the delete queue up behind it, stamp first.
    let release!: () => void;
    const gate = new Promise<void>(res => { release = res; });
    const held = withStorageLock(() => gate);
    const stampP = SyncService.stampCurrencyForChange(UID, 'USD', 'JPY');
    const deleteP = SyncService.deleteGame(UID, 'b'); // marks pendingDeletes synchronously
    release();
    await held;
    const stamped = await stampP;
    await deleteP;
    await flush();
    expect(stamped.map(g => g.id)).toEqual(['a']);
    expect(savedIds()).toEqual(['a']);
    expect(deleteGameFromFirestore).toHaveBeenCalledWith(UID, 'b');
    expect((await StorageService.loadGames()).map(g => g.id)).toEqual(['a']);
  });

  it('a failed local write unmarks every id and rethrows', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    await StorageService.saveGames([game('a', { syncedAt: T1 })]);
    const spy = jest.spyOn(StorageService, 'saveGames').mockRejectedValueOnce(new Error('disk full'));
    await expect(SyncService.stampCurrencyForChange(UID, 'USD', 'JPY')).rejects.toThrow('disk full');
    spy.mockRestore();
    expect(saveGameToFirestore).not.toHaveBeenCalled();

    // No protection left behind: a newer remote wins the next merge.
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([game('a', { syncedAt: T2, name: 'Remote' })]);
    await SyncService.loadGames(UID, () => {});
    await flush();
    expect((await StorageService.loadGames())[0].name).toBe('Remote');
  });

  it('signed out: stamps locally and writes nothing to Firestore', async () => {
    await StorageService.saveGames([game('a')]);
    const stamped = await SyncService.stampCurrencyForChange(null, 'USD', 'JPY');
    expect(stamped).toHaveLength(1);
    expect((await StorageService.loadGames())[0].currency).toBe('USD');
    await flush();
    expect(saveGameToFirestore).not.toHaveBeenCalled();
  });

  it('nothing to stamp: no write at all', async () => {
    await StorageService.saveGames([game('a', { currency: 'EUR' })]);
    const spy = jest.spyOn(StorageService, 'saveGames');
    expect(await SyncService.stampCurrencyForChange(UID, 'USD', 'JPY')).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  // --- I5 (product decision 2026-11-28): active games take the NEW currency ---

  it('moves an active game stamped with the old currency to the new one', async () => {
    await StorageService.saveGames([game('live', { status: 'active', currency: 'USD' })]);
    const stamped = await SyncService.stampCurrencyForChange(UID, 'USD', 'GBP');
    expect(stamped.map(g => [g.id, g.currency])).toEqual([['live', 'GBP']]);
    expect((await StorageService.loadGames())[0].currency).toBe('GBP');
    await flush();
    expect(savedIds()).toEqual(['live']);
  });

  it('gives an unstamped active game the new currency', async () => {
    await StorageService.saveGames([game('live', { status: 'active' })]);
    await SyncService.stampCurrencyForChange(UID, 'USD', 'GBP');
    expect((await StorageService.loadGames())[0].currency).toBe('GBP');
  });

  it('gives an unstamped completed game the old currency, and leaves a stamped one untouched', async () => {
    await StorageService.saveGames([
      game('old', { status: 'completed' }),
      game('kept', { status: 'completed', currency: 'EUR' }),
    ]);
    const stamped = await SyncService.stampCurrencyForChange(UID, 'USD', 'GBP');
    expect(stamped.map(g => g.id)).toEqual(['old']);
    const byId = new Map((await StorageService.loadGames()).map(g => [g.id, g]));
    expect(byId.get('old')!.currency).toBe('USD');
    expect(byId.get('kept')!.currency).toBe('EUR');
    await flush();
    expect(savedIds()).toEqual(['old']);
  });

  it('marks a moved active game pending, so a newer remote in the old currency cannot revert it', async () => {
    const T1 = new Date('2026-07-01T00:00:00Z');
    const T2 = new Date('2026-07-02T00:00:00Z');
    await StorageService.saveGames([game('live', { status: 'active', currency: 'USD', syncedAt: T1 })]);
    (saveGameToFirestore as jest.Mock).mockReturnValue(new Promise<void>(() => {}));
    await SyncService.stampCurrencyForChange(UID, 'USD', 'GBP');
    (fetchGamesFromFirestore as jest.Mock).mockResolvedValue([game('live', { status: 'active', currency: 'USD', syncedAt: T2 })]);
    await SyncService.loadGames(UID, () => {});
    await flush();
    expect((await StorageService.loadGames())[0].currency).toBe('GBP');
  });
});

describe('SyncService.saveGame keeps a stored currency stamp', () => {
  const lastSend = () => (saveGameToFirestore as jest.Mock).mock.calls.at(-1)![1] as Game;

  async function saveBehindStamp(g: Game, edited: Game): Promise<Game> {
    await StorageService.saveGames([g]);
    let release!: () => void;
    const gate = new Promise<void>(res => { release = res; });
    const held = withStorageLock(() => gate);
    const stampP = SyncService.stampCurrencyForChange(UID, 'USD', 'JPY');
    const saveP = SyncService.saveGame(UID, edited); // pre-stamp copy
    release();
    await held;
    await stampP;
    await saveP;
    await flush();
    return (await StorageService.loadGames()).find(x => x.id === g.id)!;
  }

  it('a save queued behind the stamp keeps the stamp on an active game', async () => {
    const g = game('a', { status: 'active', currency: 'USD' });
    const stored = await saveBehindStamp(g, { ...g, name: 'edited' } as Game);
    expect(stored.currency).toBe('JPY');
    expect(stored.name).toBe('edited');
    expect(lastSend().currency).toBe('JPY');
  });

  it('unstamped completed game keeps OLD after a queued save', async () => {
    const g = game('b');
    const stored = await saveBehindStamp(g, { ...g, name: 'edited' } as Game);
    expect(stored.currency).toBe('USD');
    expect(stored.name).toBe('edited');
    expect(lastSend().currency).toBe('USD');
  });

  it('a new game with no stored row keeps its own currency', async () => {
    await SyncService.saveGame(UID, game('n', { currency: 'EUR' }));
    await flush();
    expect((await StorageService.loadGames()).find(x => x.id === 'n')!.currency).toBe('EUR');
    expect(lastSend().currency).toBe('EUR');
  });

  it('an empty stored currency does not override the incoming one', async () => {
    await StorageService.saveGames([game('e', { currency: '' as any })]);
    await SyncService.saveGame(UID, game('e', { currency: 'EUR' }));
    await flush();
    expect((await StorageService.loadGames()).find(x => x.id === 'e')!.currency).toBe('EUR');
    expect(lastSend().currency).toBe('EUR');
  });
});
