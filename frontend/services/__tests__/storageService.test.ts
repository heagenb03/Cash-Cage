import AsyncStorage from '@react-native-async-storage/async-storage';

import { Game } from '@/types/game';
import { GAMES_BACKUP_LIMIT, GAMES_BACKUP_MAX_CHARS, StorageService } from '@/services/storageService';

// Not exported from storageService.ts — mirrors the literal at storageService.ts:4.
const GAMES_KEY = '@cashcage:games';

// ---------------------------------------------------------------------------
// StorageService round-trip fidelity.
//
// loadGames() used to rebuild each player from an explicit whitelist
// ({id, name, completedAt}), silently dropping preferredPayment and
// savedPlayerId on every read. Because the stripped result is written back —
// by the background sync merge, and by every saveGame's read-modify-write —
// the loss propagated to Firestore and became permanent.
//
// Post-2.0.3, preferredPayment itself is derive-on-write only (see
// withLegacyPayment/withSynthesizedMethods in utils/paymentMethods.ts) — it is
// written to storage for a shipped 2.0.2 reader, but never carried in the
// in-memory Game returned by loadGames. The tests below that predate this
// change now assert the field on `methods`/`defaultMethod` instead, and check
// the raw AsyncStorage record where they need to prove the legacy field is
// still being written.
// ---------------------------------------------------------------------------

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: 'game1',
    name: 'Friday Night',
    date: new Date('2026-07-01T00:00:00Z'),
    status: 'active',
    players: [],
    transactions: [],
    createdAt: new Date('2026-07-01T00:00:00Z'),
    ...overrides,
  } as Game;
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('StorageService.loadGames — player field fidelity', () => {
  it('round-trips preferredPayment and savedPlayerId on a player', async () => {
    // Source of truth is methods/defaultMethod, NOT preferredPayment — the player is
    // never given one. That makes the raw-store check below prove real DERIVATION on
    // write, rather than merely passing an already-present field through unchanged.
    const game = makeGame({
      players: [
        {
          id: 'p1',
          name: 'Alice',
          methods: { venmo: 'alice-h' },
          defaultMethod: 'venmo',
          savedPlayerId: 'sp_alice',
        },
      ],
    });

    await StorageService.saveGames([game]);
    const [loaded] = await StorageService.loadGames();

    // preferredPayment itself no longer lives on the in-memory object — Player has no
    // such field to check via the type system, so cast to prove it at runtime too.
    expect(loaded.players[0].methods).toEqual({ venmo: 'alice-h' });
    expect(loaded.players[0].defaultMethod).toBe('venmo');
    expect((loaded.players[0] as any).preferredPayment).toBeUndefined();
    expect(loaded.players[0].savedPlayerId).toBe('sp_alice');

    // The legacy field IS still on the raw store, derived from methods, for a
    // shipped 2.0.2 reader.
    const raw = JSON.parse((await AsyncStorage.getItem(GAMES_KEY)) as string);
    expect(raw[0].players[0].preferredPayment).toEqual({ method: 'venmo', handle: 'alice-h' });
  });

  it('round-trips a preferredPayment with no handle (e.g. cash)', async () => {
    // Again sourced from methods/defaultMethod (a label-only entry: present with no
    // handle), not a pre-existing preferredPayment, so the raw-store check proves
    // derivation rather than pass-through.
    const game = makeGame({
      players: [{ id: 'p1', name: 'Alice', methods: { cash: '' }, defaultMethod: 'cash' }],
    });

    await StorageService.saveGames([game]);
    const [loaded] = await StorageService.loadGames();

    expect(loaded.players[0].methods).toEqual({ cash: '' });
    expect(loaded.players[0].defaultMethod).toBe('cash');

    const raw = JSON.parse((await AsyncStorage.getItem(GAMES_KEY)) as string);
    expect(raw[0].players[0].preferredPayment).toEqual({ method: 'cash' });
  });

  it('keeps reopened through save and load', async () => {
    await StorageService.saveGames([makeGame({ reopened: true })]);
    const [loaded] = await StorageService.loadGames();
    expect(loaded.reopened).toBe(true);
  });

  it('still deserializes completedAt into a Date and leaves it undefined when absent', async () => {
    const game = makeGame({
      players: [
        { id: 'p1', name: 'Alice', completedAt: new Date('2026-07-02T10:00:00Z') },
        { id: 'p2', name: 'Bob' },
      ],
    });

    await StorageService.saveGames([game]);
    const [loaded] = await StorageService.loadGames();

    expect(loaded.players[0].completedAt).toBeInstanceOf(Date);
    expect(loaded.players[0].completedAt?.toISOString()).toBe('2026-07-02T10:00:00.000Z');
    expect(loaded.players[1].completedAt).toBeUndefined();
  });

  it('survives repeated load/save cycles — the user-reported "gone after the 2nd close"', async () => {
    const game = makeGame({
      players: [
        { id: 'p1', name: 'Alice', methods: { cashapp: 'alice-c' }, defaultMethod: 'cashapp' },
      ],
    });
    await StorageService.saveGames([game]);

    // Each app launch reads storage and (via sync merge / saveGame) writes it back.
    for (let launch = 0; launch < 3; launch++) {
      const loaded = await StorageService.loadGames();
      await StorageService.saveGames(loaded);
    }

    const [final] = await StorageService.loadGames();
    expect(final.players[0].methods).toEqual({ cashapp: 'alice-c' });
    expect(final.players[0].defaultMethod).toBe('cashapp');

    // The re-derived legacy field must not decay across cycles either.
    const raw = JSON.parse((await AsyncStorage.getItem(GAMES_KEY)) as string);
    expect(raw[0].players[0].preferredPayment).toEqual({ method: 'cashapp', handle: 'alice-c' });
  });

  it('does not strip other games when storage is read and written back', async () => {
    // SyncService.saveGame does loadGames -> replace one game -> saveGames, so a
    // lossy read damages every *untouched* game in the same write.
    const gameA = makeGame({
      id: 'gameA',
      players: [{ id: 'p1', name: 'Alice', methods: { venmo: 'a-h' }, defaultMethod: 'venmo' }],
    });
    const gameB = makeGame({ id: 'gameB', players: [{ id: 'p2', name: 'Bob' }] });
    await StorageService.saveGames([gameA, gameB]);

    const current = await StorageService.loadGames();
    const editedB = { ...gameB, name: 'Saturday' };
    await StorageService.saveGames(current.map(g => (g.id === 'gameB' ? editedB : g)));

    const loadedA = (await StorageService.loadGames()).find(g => g.id === 'gameA')!;
    expect(loadedA.players[0].methods).toEqual({ venmo: 'a-h' });
    expect(loadedA.players[0].defaultMethod).toBe('venmo');
  });
});

describe('StorageService.loadGames — game field fidelity', () => {
  it('round-trips defaultBuyIn, including an explicit 0 (off)', async () => {
    await StorageService.saveGames([
      makeGame({ id: 'g1', defaultBuyIn: 20 }),
      makeGame({ id: 'g2', defaultBuyIn: 0 }),
    ]);
    const loaded = await StorageService.loadGames();

    expect(loaded.find(g => g.id === 'g1')?.defaultBuyIn).toBe(20);
    expect(loaded.find(g => g.id === 'g2')?.defaultBuyIn).toBe(0);
  });
});

describe('StorageService — methods/defaultMethod persistence and legacy dual-write', () => {
  it('round-trips methods and defaultMethod on a player', async () => {
    const game: any = {
      id: 'g1', name: 'G', date: new Date(), createdAt: new Date(), status: 'active',
      players: [{ id: 'p1', name: 'Alice', methods: { venmo: 'alice-h', zelle: 'a@x.com' }, defaultMethod: 'zelle' }],
      transactions: [],
    };
    await StorageService.saveGames([game]);
    const loaded = (await StorageService.loadGames())[0];
    expect(loaded.players[0].methods).toEqual({ venmo: 'alice-h', zelle: 'a@x.com' });
    expect(loaded.players[0].defaultMethod).toBe('zelle');
  });

  it('writes a derived legacy preferredPayment for a 2.0.2 reader', async () => {
    const game: any = {
      id: 'g1', name: 'G', date: new Date(), createdAt: new Date(), status: 'active',
      players: [{ id: 'p1', name: 'Alice', methods: { venmo: 'alice-h', zelle: 'a@x.com' }, defaultMethod: 'zelle' }],
      transactions: [],
    };
    await StorageService.saveGames([game]);
    const raw = JSON.parse((await AsyncStorage.getItem(GAMES_KEY)) as string);
    expect(raw[0].players[0].preferredPayment).toEqual({ method: 'zelle', handle: 'a@x.com' });
  });

  it('synthesizes methods from a legacy-only stored record', async () => {
    await AsyncStorage.setItem(GAMES_KEY, JSON.stringify([{
      id: 'g1', name: 'G', date: new Date().toISOString(), createdAt: new Date().toISOString(), status: 'active',
      players: [{ id: 'p1', name: 'Alice', preferredPayment: { method: 'venmo', handle: 'alice-h' } }],
      transactions: [],
    }]));
    const loaded = (await StorageService.loadGames())[0];
    expect(loaded.players[0].methods).toEqual({ venmo: 'alice-h' });
    expect(loaded.players[0].defaultMethod).toBe('venmo');
  });

  it('synthesizes a label-only legacy record without inventing a handle', async () => {
    await AsyncStorage.setItem(GAMES_KEY, JSON.stringify([{
      id: 'g1', name: 'G', date: new Date().toISOString(), createdAt: new Date().toISOString(), status: 'active',
      players: [{ id: 'p1', name: 'Alice', preferredPayment: { method: 'venmo' } }],
      transactions: [],
    }]));
    const loaded = (await StorageService.loadGames())[0];
    expect(loaded.players[0].methods).toEqual({ venmo: '' });
    expect(loaded.players[0].defaultMethod).toBe('venmo');
  });

  it('prefers stored methods over a stale legacy field when both are present', async () => {
    await AsyncStorage.setItem(GAMES_KEY, JSON.stringify([{
      id: 'g1', name: 'G', date: new Date().toISOString(), createdAt: new Date().toISOString(), status: 'active',
      players: [{
        id: 'p1', name: 'Alice',
        preferredPayment: { method: 'venmo', handle: 'stale' },
        methods: { cashapp: 'fresh' }, defaultMethod: 'cashapp',
      }],
      transactions: [],
    }]));
    const loaded = (await StorageService.loadGames())[0];
    expect(loaded.players[0].methods).toEqual({ cashapp: 'fresh' });
    expect(loaded.players[0].defaultMethod).toBe('cashapp');
  });
});

/**
 * bug-420. Heagen reported the vanishing methods while editing payments BOTH on the Saved
 * Players tab and mid-game, and game players persist through a different path than the
 * saved-players pool. The fix (applyPaymentInvariant keeps every PRESENT method, handle or
 * not) only reaches the user if a '' handle survives this round trip too.
 */
describe('StorageService — a handle-less method survives the round trip (bug-420)', () => {
  it('round-trips a non-default method stored with an empty handle', async () => {
    const game: any = {
      id: 'g1', name: 'G', date: new Date(), createdAt: new Date(), status: 'active',
      players: [{
        id: 'p1', name: 'Alice',
        methods: { cash: '', venmo: 'alice-h' },
        defaultMethod: 'venmo',
      }],
      transactions: [],
    };
    await StorageService.saveGames([game]);
    const loaded = (await StorageService.loadGames())[0];
    expect(loaded.players[0].methods).toEqual({ cash: '', venmo: 'alice-h' });
    expect(loaded.players[0].defaultMethod).toBe('venmo');
  });

  it('leaves the derived legacy field tracking the DEFAULT only', async () => {
    // The extra blank entry must not change what a 2.0.2 reader sees.
    const game: any = {
      id: 'g1', name: 'G', date: new Date(), createdAt: new Date(), status: 'active',
      players: [{
        id: 'p1', name: 'Alice',
        methods: { cash: '', venmo: 'alice-h' },
        defaultMethod: 'venmo',
      }],
      transactions: [],
    };
    await StorageService.saveGames([game]);
    const raw = JSON.parse((await AsyncStorage.getItem(GAMES_KEY)) as string);
    expect(raw[0].players[0].preferredPayment).toEqual({ method: 'venmo', handle: 'alice-h' });
    expect(raw[0].players[0].methods).toEqual({ cash: '', venmo: 'alice-h' });
  });
});

// ---------------------------------------------------------------------------
// Ultra review 1.1: loadGames used to return [] on ANY failure, and every
// read-modify-write caller then saved from that empty list, erasing every other
// local game. Writers now read through loadGamesForWrite, which throws on a failed
// read; both loaders repair a game with missing lists and back up unparseable text.
// ---------------------------------------------------------------------------
describe('StorageService game loaders — failed reads (bug 1.1)', () => {
  const BACKUP_KEY = '@cashcage:games.corrupt';

  it('loadGamesForWrite throws when the read fails', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('io'));
    await expect(StorageService.loadGamesForWrite()).rejects.toThrow('io');
  });

  it('loadGames returns [] when the read fails', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('io'));
    await expect(StorageService.loadGames()).resolves.toEqual([]);
  });

  it('one game missing players/transactions does not hide the others', async () => {
    const good = makeGame({ id: 'good' });
    const { players: _p, transactions: _t, ...bad } = makeGame({ id: 'bad' }) as any;
    await AsyncStorage.setItem(GAMES_KEY, JSON.stringify([good, bad, null]));
    const games = await StorageService.loadGamesForWrite();
    expect(games.map(g => g.id)).toEqual(['good', 'bad']);
    expect(games[1].players).toEqual([]);
    expect(games[1].transactions).toEqual([]);
  });

  // Ultra review 3.2: the repaired copy must never be pushed over an intact remote one,
  // so it is marked, and the mark survives being written back locally.
  it('marks a repaired game listsRepaired, keeps the mark through a save, and leaves intact games unmarked', async () => {
    const good = makeGame({ id: 'good' });
    const { transactions: _t, ...bad } = makeGame({ id: 'bad' }) as any;
    await AsyncStorage.setItem(GAMES_KEY, JSON.stringify([good, bad]));
    const games = await StorageService.loadGamesForWrite();
    expect(games[0].listsRepaired).toBeUndefined();
    expect(games[1].listsRepaired).toBe(true);
    await StorageService.saveGames(games);
    const again = await StorageService.loadGamesForWrite();
    expect(again[0].listsRepaired).toBeUndefined();
    expect(again[1].listsRepaired).toBe(true);
  });

  const readBackup = async (key = BACKUP_KEY): Promise<{ at: number; raw: string }[]> =>
    JSON.parse((await AsyncStorage.getItem(key)) as string);

  it('unparseable text is backed up and reads as []; the same text is not stored twice', async () => {
    await AsyncStorage.setItem(GAMES_KEY, '[{"id":"g1",');
    await expect(StorageService.loadGamesForWrite()).resolves.toEqual([]);
    await expect(StorageService.loadGamesForWrite()).resolves.toEqual([]);
    expect((await readBackup()).map(e => e.raw)).toEqual(['[{"id":"g1",']);
  });

  it('a non-array top level is backed up and reads as []', async () => {
    await AsyncStorage.setItem(GAMES_KEY, '{"id":"g1"}');
    await expect(StorageService.loadGames()).resolves.toEqual([]);
    expect((await readBackup()).map(e => e.raw)).toEqual(['{"id":"g1"}']);
  });

  it("backs up unreadable games under the account's key", async () => {
    await AsyncStorage.setItem(GAMES_KEY, '{oops');
    await expect(StorageService.loadGamesForWrite('u1')).resolves.toEqual([]);
    const entries = await readBackup('@cashcage:games.corrupt:u1');
    expect(entries).toHaveLength(1);
    expect(entries[0].raw).toBe('{oops');
    expect(await AsyncStorage.getItem(BACKUP_KEY)).toBeNull();
  });

  it('keeps a second corruption', async () => {
    await AsyncStorage.setItem(GAMES_KEY, '{one');
    await StorageService.loadGamesForWrite('u1');
    await AsyncStorage.setItem(GAMES_KEY, '{two');
    await StorageService.loadGamesForWrite('u1');
    expect((await readBackup('@cashcage:games.corrupt:u1')).map(e => e.raw)).toEqual(['{one', '{two']);
  });

  it('caps the backup at GAMES_BACKUP_LIMIT, dropping the oldest', async () => {
    for (const raw of ['{a', '{b', '{c', '{d']) {
      await AsyncStorage.setItem(GAMES_KEY, raw);
      await StorageService.loadGamesForWrite('u1');
    }
    expect(GAMES_BACKUP_LIMIT).toBe(3);
    expect((await readBackup('@cashcage:games.corrupt:u1')).map(e => e.raw)).toEqual(['{b', '{c', '{d']);
  });

  it('drops the oldest entries when the total would exceed GAMES_BACKUP_MAX_CHARS', async () => {
    const big = (c: string) => '{' + c.repeat(Math.floor(GAMES_BACKUP_MAX_CHARS * 0.4));
    for (const raw of [big('a'), big('b'), big('c')]) {
      await AsyncStorage.setItem(GAMES_KEY, raw);
      await StorageService.loadGamesForWrite('u1');
    }
    const entries = await readBackup('@cashcage:games.corrupt:u1');
    expect(entries.map(e => e.raw)).toEqual([big('b'), big('c')]);
    expect(JSON.stringify(entries).length).toBeLessThanOrEqual(GAMES_BACKUP_MAX_CHARS);
  });

  it('measures the cap on the stored JSON, not the raw lengths', async () => {
    // Quotes and backslashes double in JSON: raw ~0.4M chars each, ~0.8M stored each.
    const escaped = (c: string) => '{' + '"\\'.repeat(Math.floor(GAMES_BACKUP_MAX_CHARS * 0.2)) + c;
    for (const raw of [escaped('a'), escaped('b'), escaped('c')]) {
      await AsyncStorage.setItem(GAMES_KEY, raw);
      await StorageService.loadGamesForWrite('u1');
    }
    const stored = (await AsyncStorage.getItem('@cashcage:games.corrupt:u1'))!;
    expect(stored.length).toBeLessThanOrEqual(GAMES_BACKUP_MAX_CHARS);
    expect((JSON.parse(stored) as { raw: string }[]).map(e => e.raw)).toEqual([escaped('c')]);
  });

  it('still stores a single entry larger than the max, alone', async () => {
    await AsyncStorage.setItem(GAMES_KEY, '{small');
    await StorageService.loadGamesForWrite('u1');
    const huge = '{' + 'z'.repeat(GAMES_BACKUP_MAX_CHARS + 10);
    await AsyncStorage.setItem(GAMES_KEY, huge);
    await StorageService.loadGamesForWrite('u1');
    expect((await readBackup('@cashcage:games.corrupt:u1')).map(e => e.raw)).toEqual([huge]);
  });

  it('backs up without a uid to the unscoped key', async () => {
    await AsyncStorage.setItem(GAMES_KEY, '{oops');
    await expect(StorageService.loadGames()).resolves.toEqual([]);
    expect((await readBackup()).map(e => e.raw)).toEqual(['{oops']);
  });

  it('wraps a legacy plain-text backup as one entry instead of dropping it', async () => {
    await AsyncStorage.setItem(BACKUP_KEY, 'old raw text');
    await AsyncStorage.setItem(GAMES_KEY, '{new');
    await StorageService.loadGamesForWrite();
    const entries = await readBackup();
    expect(entries.map(e => e.raw)).toEqual(['old raw text', '{new']);
    expect(entries[0].at).toBe(0);
  });

  it('loadGamesForWrite throws when the backup cannot be written', async () => {
    await AsyncStorage.setItem(GAMES_KEY, 'not json');
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('full'));
    await expect(StorageService.loadGamesForWrite()).rejects.toThrow('full');
  });

  it('loadGames returns [] when the backup cannot be written', async () => {
    await AsyncStorage.setItem(GAMES_KEY, 'not json');
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('full'));
    await expect(StorageService.loadGames()).resolves.toEqual([]);
  });
});

describe('games owner key (bug-772)', () => {
  const OWNER_KEY = '@cashcage:gamesOwner';

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.restoreAllMocks();
  });

  it('round-trips the owner uid', async () => {
    await StorageService.saveGamesOwner('u1');
    await expect(StorageService.loadGamesOwner()).resolves.toBe('u1');
  });

  it('is null when nothing is stored', async () => {
    await expect(StorageService.loadGamesOwner()).resolves.toBeNull();
  });

  it('rejects when the read fails (a read error is not "no owner")', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('boom'));
    await expect(StorageService.loadGamesOwner()).rejects.toThrow('boom');
  });

  it('saveGamesOwner throws on a write error', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('full'));
    await expect(StorageService.saveGamesOwner('u1')).rejects.toThrow('full');
  });

  it('clearAll removes the owner key', async () => {
    await StorageService.saveGamesOwner('u1');
    await StorageService.clearAll();
    await expect(StorageService.loadGamesOwner()).resolves.toBeNull();
  });

  it('clearAll removes the owner key last: a failed clear leaves the games gone', async () => {
    await AsyncStorage.setItem(GAMES_KEY, '[]');
    await StorageService.saveGamesOwner('u1');
    const removeItem = AsyncStorage.removeItem as jest.Mock;
    const real = removeItem.getMockImplementation()!;
    removeItem.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key === OWNER_KEY) throw new Error('nope');
      return real(key, ...rest);
    });
    await expect(StorageService.clearAll()).rejects.toThrow('nope');
    removeItem.mockImplementation(real);
    expect(await AsyncStorage.getItem(GAMES_KEY)).toBeNull();
  });
});

describe('StorageService.loadGames — activity', () => {
  it('loads activity with at as Date', async () => {
    const at = new Date('2026-12-23T10:00:00Z');
    await StorageService.saveGames([
      makeGame({ activity: [{ id: 'a1', at, kind: 'buyin_set', playerId: 'p1', playerName: 'Ann', to: 50 }] }),
    ]);
    const [loaded] = await StorageService.loadGames();

    expect(loaded.activity).toHaveLength(1);
    expect(loaded.activity![0].at).toBeInstanceOf(Date);
    expect(loaded.activity![0].at.getTime()).toBe(at.getTime());
    expect(loaded.activity![0].playerName).toBe('Ann');
  });

  it('a game without activity loads with activity undefined', async () => {
    await StorageService.saveGames([makeGame()]);
    const [loaded] = await StorageService.loadGames();

    expect(loaded.activity).toBeUndefined();
  });
});
