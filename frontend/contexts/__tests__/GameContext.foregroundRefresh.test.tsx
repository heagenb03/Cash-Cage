import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

let mockUser: { uid: string } | null = null;
let mockOnline = true;
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/contexts/NetworkContext', () => ({ useNetwork: () => ({ isOnline: mockOnline }) }));
jest.mock('@/contexts/GameDefaultsContext', () => ({
  useGameDefaults: () => ({
    defaultCashUnit: 1,
    defaultSettlementMode: 'standard',
    defaultTolerance: 2.5,
    defaultBuyIn: 20,
  }),
}));
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({ currency: 'USD', currencyReady: true }),
}));
let mockActiveId: string | null = null;
jest.mock('@/services/storageService', () => ({
  StorageService: {
    clearAll: jest.fn(() => Promise.resolve()),
    loadActiveGameId: jest.fn(() => Promise.resolve(mockActiveId)),
    saveActiveGameId: jest.fn(() => Promise.resolve()),
  },
}));
const mockRestartIfIdle = jest.fn(() => Promise.resolve(true));
jest.mock('@/services/firebaseService', () => ({
  restartFirestoreNetwork: jest.fn(() => Promise.resolve()),
  restartFirestoreNetworkIfIdle: () => mockRestartIfIdle(),
}));
jest.mock('@/services/savedPlayersService', () => ({
  loadSavedPlayers: jest.fn(() => Promise.resolve([])),
}));

type LoadCall = {
  uid: string | null;
  signal?: AbortSignal;
  update: (games: Game[]) => void;
  settle: () => void;
};
const calls: LoadCall[] = [];
let mockLocal: Game[] = [];
jest.mock('@/services/syncService', () => ({
  SyncService: {
    loadGames: jest.fn(
      (
        uid: string | null,
        onUpdate: (games: Game[]) => void,
        signal?: AbortSignal,
        onRemoteSettled?: () => void,
      ) => {
        // Like the real service: an aborted load never delivers or settles.
        calls.push({
          uid,
          signal,
          update: games => {
            if (!signal?.aborted) onUpdate(games);
          },
          settle: () => {
            if (!signal?.aborted) onRemoteSettled?.();
          },
        });
        return Promise.resolve(mockLocal);
      },
    ),
    clearPendingMutations: jest.fn(),
    saveGame: jest.fn(() => Promise.resolve()),
    deleteGame: jest.fn(() => Promise.resolve()),
  },
  withStorageLock: jest.fn(async (op: () => Promise<unknown>) => op()),
}));

let mockForeground: { enabled: boolean; onRefresh: () => void } | null = null;
jest.mock('@/hooks/useForegroundRefresh', () => ({
  useForegroundRefresh: (p: { enabled: boolean; onRefresh: () => void }) => {
    mockForeground = p;
  },
}));

import { GameProvider, useGame } from '@/contexts/GameContext';
import { SyncService } from '@/services/syncService';
import { loadSavedPlayers } from '@/services/savedPlayersService';
import type { Game } from '@/types/game';

const mockLoadGames = SyncService.loadGames as jest.Mock;
const mockLoadSaved = loadSavedPlayers as jest.Mock;

let seen: ReturnType<typeof useGame> | null = null;
const loadingLog: boolean[] = [];
function Probe() {
  seen = useGame();
  loadingLog.push(seen.loading);
  return null;
}
const tree = () => (
  <GameProvider>
    <Probe />
  </GameProvider>
);

function makeGame(id: string, buyIn = 20, syncedAt = 1): Game {
  return {
    id,
    name: `Game ${id}`,
    date: new Date('2026-12-20T20:00:00Z'),
    status: 'active',
    createdAt: new Date('2026-12-20T19:00:00Z'),
    currency: 'USD',
    syncedAt: new Date(syncedAt),
    players: [{ id: 'p1', name: 'Ann' }],
    transactions: [
      { id: 't1', playerId: 'p1', type: 'buyin', amount: buyIn, timestamp: new Date('2026-12-20T20:01:00Z') },
    ],
  } as Game;
}

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(tree());
  });
  return r;
}
async function run(fn: () => void) {
  await act(async () => {
    fn();
  });
}
async function refresh() {
  await run(() => mockForeground!.onRefresh());
}
const last = () => calls[calls.length - 1];

/** Mounts with g1 (active) and g2 loaded and the first load's merge settled. */
async function mountSettled() {
  mockLocal = [makeGame('g1'), makeGame('g2')];
  mockActiveId = 'g1';
  const r = await mount();
  await run(() => last().update([makeGame('g1'), makeGame('g2')]));
  await run(() => last().settle());
  return r;
}

afterEach(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  mockRestartIfIdle.mockClear();
  calls.length = 0;
  loadingLog.length = 0;
  mockLocal = [];
  mockActiveId = null;
  mockUser = { uid: 'u1' };
  mockOnline = true;
  mockForeground = null;
  seen = null;
  mockLoadGames.mockClear();
  mockLoadSaved.mockClear();
});

describe('GameContext foreground refresh', () => {
  it('is enabled only when signed in and online', async () => {
    mockUser = null;
    const r = await mount();
    expect(mockForeground!.enabled).toBe(false);
    mockUser = { uid: 'u1' };
    await run(() => r.update(tree()));
    expect(mockForeground!.enabled).toBe(true);
    mockOnline = false;
    await run(() => r.update(tree()));
    expect(mockForeground!.enabled).toBe(false);
    r.unmount();
  });

  it("skips while the first load's fetch is in flight", async () => {
    const r = await mount();
    expect(calls).toHaveLength(1);
    await refresh();
    expect(calls).toHaveLength(1);
    await run(() => last().settle());
    loadingLog.length = 0;
    await refresh();
    expect(calls).toHaveLength(2);
    expect(last().uid).toBe('u1');
    expect(loadingLog).not.toContain(true);
    r.unmount();
  });

  it('runs as a quiet load: loading stays false and the local snapshot is not re-applied', async () => {
    const r = await mountSettled();
    const gamesBefore = seen!.games;
    const activeBefore = seen!.activeGame;
    mockLocal = [makeGame('g1'), makeGame('g2')]; // fresh objects from storage
    loadingLog.length = 0;
    await refresh();
    expect(loadingLog).not.toContain(true);
    expect(seen!.games).toBe(gamesBefore);
    expect(seen!.activeGame).toBe(activeBefore);
    r.unmount();
  });

  it('also reloads saved players', async () => {
    const r = await mountSettled();
    const before = mockLoadSaved.mock.calls.length;
    await refresh();
    expect(mockLoadSaved.mock.calls.length).toBe(before + 1);
    expect(mockLoadSaved.mock.calls[mockLoadSaved.mock.calls.length - 1][0]).toBe('u1');
    r.unmount();
  });

  it('an unchanged merge keeps the existing references', async () => {
    const r = await mountSettled();
    const gamesBefore = seen!.games;
    const activeBefore = seen!.activeGame;
    expect(activeBefore?.id).toBe('g1');
    await refresh();
    await run(() => last().update([makeGame('g1', 20, 5), makeGame('g2', 20, 5)]));
    expect(seen!.games).toBe(gamesBefore);
    expect(seen!.activeGame).toBe(activeBefore);
    r.unmount();
  });

  it('a changed merge swaps only the changed game', async () => {
    const r = await mountSettled();
    const g2Before = seen!.games[1];
    await refresh();
    await run(() => last().update([makeGame('g1', 40, 5), makeGame('g2', 20, 5)]));
    expect(seen!.activeGame!.transactions[0].amount).toBe(40);
    expect(seen!.games[0].transactions[0].amount).toBe(40);
    expect(seen!.games[1]).toBe(g2Before);
    r.unmount();
  });

  it('an edit made while the refresh fetch runs survives the merge landing', async () => {
    const r = await mountSettled();
    await refresh();
    const edited = makeGame('g1', 70);
    await act(async () => {
      await seen!.updateGame(edited);
    });
    // The merge read storage before the edit's save took the lock: it carries the old buy-in.
    await run(() => last().update([makeGame('g1', 20, 5), makeGame('g2', 20, 5)]));
    expect(seen!.activeGame!.transactions[0].amount).toBe(70);
    expect(seen!.games.find(g => g.id === 'g1')!.transactions[0].amount).toBe(70);
    r.unmount();
  });

  it('a settlement cache written onto the open game does not count as a change', async () => {
    const r = await mountSettled();
    const activeBefore = seen!.activeGame!;
    // GameService.cacheSettlements writes onto the state object itself.
    (activeBefore as any).cachedSettlements = { settlements: [], metadata: {} };
    (activeBefore as any).transactionHash = 'h';
    await refresh();
    await run(() => last().update([makeGame('g1', 20, 5), makeGame('g2', 20, 5)]));
    expect(seen!.activeGame).toBe(activeBefore);
    r.unmount();
  });

  it('the active game missing from the merge becomes null', async () => {
    const r = await mountSettled();
    await refresh();
    await run(() => last().update([makeGame('g2', 20, 5)]));
    expect(seen!.activeGame).toBeNull();
    expect(seen!.games.map(g => g.id)).toEqual(['g2']);
    r.unmount();
  });

  it('a load that rejects does not block later refreshes', async () => {
    const r = await mountSettled();
    mockLoadGames.mockImplementationOnce(() => Promise.reject(new Error('hydrate failed')));
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await refresh();
    errSpy.mockRestore();
    const before = mockLoadGames.mock.calls.length;
    await refresh();
    expect(mockLoadGames.mock.calls.length).toBe(before + 1);
    r.unmount();
  });

  it("a uid switch resets the in-flight count and the old uid's merge never lands", async () => {
    const r = await mountSettled();
    await refresh(); // u1 refresh, not settled
    const u1Refresh = last();
    expect(u1Refresh.uid).toBe('u1');
    mockUser = { uid: 'u2' };
    mockLocal = [];
    await run(() => r.update(tree()));
    const u2Load = last();
    expect(u2Load.uid).toBe('u2');
    await run(() => u2Load.update([makeGame('b1')]));
    await run(() => u2Load.settle());
    await refresh();
    expect(last().uid).toBe('u2');
    expect(last()).not.toBe(u2Load);
    await run(() => u1Refresh.update([makeGame('g1'), makeGame('g2')]));
    expect(seen!.games.map(g => g.id)).toEqual(['b1']);
    r.unmount();
  });

  it("an old uid's load that rejects after a switch does not release the new uid's fetch", async () => {
    const r = await mountSettled();
    let rejectOld!: (e: Error) => void;
    mockLoadGames.mockImplementationOnce(
      () => new Promise<Game[]>((_res, rej) => {
        rejectOld = rej;
      }),
    );
    await refresh(); // u1 quiet refresh, hydrate still pending
    mockUser = { uid: 'u2' };
    mockLocal = [];
    await run(() => r.update(tree())); // u2's first load starts, not settled
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => {
      rejectOld(new Error('hydrate failed'));
    });
    errSpy.mockRestore();
    const before = mockLoadGames.mock.calls.length;
    await refresh();
    expect(mockLoadGames.mock.calls.length).toBe(before); // u2's fetch is still in flight
    r.unmount();
  });

  it('restarts the network, idle-only, when the refresh has no server answer after 1 s', async () => {
    const r = await mountSettled();
    jest.useFakeTimers();
    await refresh();
    await act(async () => {
      jest.advanceTimersByTime(999);
    });
    expect(mockRestartIfIdle).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(mockRestartIfIdle).toHaveBeenCalledTimes(1);
    r.unmount();
  });

  it('does not restart when the refresh got a server answer within 1 s', async () => {
    const r = await mountSettled();
    jest.useFakeTimers();
    await refresh();
    await run(() => last().settle());
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(mockRestartIfIdle).not.toHaveBeenCalled();
    r.unmount();
  });

  it('skips the refresh while the reconnect load is about to run', async () => {
    const r = await mountSettled();
    jest.useFakeTimers();
    mockOnline = false;
    await run(() => r.update(tree()));
    mockOnline = true;
    await run(() => r.update(tree())); // reconnect timer armed (2 s debounce)
    const before = calls.length;
    await refresh();
    expect(calls.length).toBe(before);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(calls.length).toBe(before + 1); // only the reconnect load
    r.unmount();
  });

  it('counts merges that changed games, for reminder recompute', async () => {
    const r = await mountSettled();
    const start = seen!.remoteMergeCount;
    await refresh();
    await run(() => last().update([makeGame('g1', 20, 5), makeGame('g2', 20, 5)]));
    await run(() => last().settle());
    expect(seen!.remoteMergeCount).toBe(start);
    await refresh();
    await run(() => last().update([makeGame('g1', 20, 6), makeGame('g2', 90, 6)]));
    expect(seen!.remoteMergeCount).toBe(start + 1);
    r.unmount();
  });

  it("full reload: an edit made while its merge runs survives the merge landing", async () => {
    const r = await mountSettled();
    await act(async () => {
      await seen!.refreshGames();
    });
    await act(async () => {
      await seen!.updateGame(makeGame('g1', 70));
    });
    await run(() => last().update([makeGame('g1', 20, 5), makeGame('g2', 20, 5)]));
    expect(seen!.activeGame!.transactions[0].amount).toBe(70);
    expect(seen!.games.find(g => g.id === 'g1')!.transactions[0].amount).toBe(70);
    r.unmount();
  });

  it('full reload: an edit made before its local snapshot lands is not reverted by it', async () => {
    const r = await mountSettled();
    let resolveLocal!: (games: Game[]) => void;
    mockLoadGames.mockImplementationOnce(
      (uid: string | null, onUpdate: (g: Game[]) => void, signal?: AbortSignal, onSettled?: () => void) => {
        calls.push({ uid, signal, update: g => onUpdate(g), settle: () => onSettled?.() });
        return new Promise<Game[]>(res => {
          resolveLocal = res;
        });
      },
    );
    let pending!: Promise<void>;
    await run(() => {
      pending = seen!.refreshGames();
    });
    await act(async () => {
      await seen!.updateGame(makeGame('g1', 70));
    });
    await act(async () => {
      resolveLocal([makeGame('g1'), makeGame('g2')]); // read before the edit's write
      await pending;
    });
    expect(seen!.activeGame!.transactions[0].amount).toBe(70);
    expect(seen!.games.find(g => g.id === 'g1')!.transactions[0].amount).toBe(70);
    r.unmount();
  });

  it("overlapping full reloads: the first merge's server change still lands", async () => {
    const r = await mountSettled();
    await act(async () => {
      await seen!.refreshGames();
    });
    const first = last();
    await act(async () => {
      await seen!.refreshGames();
    });
    await run(() => first.update([{ ...makeGame('g1', 20, 5), currency: 'EUR' } as Game, makeGame('g2', 20, 5)]));
    // The second load's own fetch never answers.
    expect(seen!.games.find(g => g.id === 'g1')!.currency).toBe('EUR');
    expect(seen!.activeGame!.currency).toBe('EUR');
    r.unmount();
  });

  it("full reload: an edit whose save is still queued when the load starts is not reverted", async () => {
    const r = await mountSettled();
    let releaseSave!: () => void;
    (SyncService.saveGame as jest.Mock).mockImplementationOnce(
      () => new Promise<void>(res => {
        releaseSave = res;
      }),
    );
    let saving!: Promise<void>;
    await run(() => {
      saving = seen!.updateGame(makeGame('g1', 70));
    });
    // The load starts after the edit, but storage still holds the pre-edit copy.
    await act(async () => {
      await seen!.refreshGames();
    });
    expect(seen!.games.find(g => g.id === 'g1')!.transactions[0].amount).toBe(70);
    expect(seen!.activeGame!.transactions[0].amount).toBe(70);
    await act(async () => {
      releaseSave();
      await saving;
    });
    r.unmount();
  });

  it('full reload: deleting the open game while the load runs does not bring it back as active', async () => {
    const r = await mountSettled();
    let resolveLocal!: (games: Game[]) => void;
    mockLoadGames.mockImplementationOnce(
      (uid: string | null, onUpdate: (g: Game[]) => void, signal?: AbortSignal, onSettled?: () => void) => {
        calls.push({ uid, signal, update: g => onUpdate(g), settle: () => onSettled?.() });
        return new Promise<Game[]>(res => {
          resolveLocal = res;
        });
      },
    );
    let pending!: Promise<void>;
    await run(() => {
      pending = seen!.refreshGames();
    });
    await act(async () => {
      await seen!.deleteGame('g1');
    });
    await act(async () => {
      resolveLocal([makeGame('g1'), makeGame('g2')]); // read before the delete; stored active id still g1
      await pending;
    });
    expect(seen!.activeGame).toBeNull();
    expect(seen!.games.map(g => g.id)).toEqual(['g2']);
    r.unmount();
  });

  it('full reload: switching the active game while the load runs is kept', async () => {
    const r = await mountSettled();
    let resolveLocal!: (games: Game[]) => void;
    mockLoadGames.mockImplementationOnce(
      (uid: string | null, onUpdate: (g: Game[]) => void, signal?: AbortSignal, onSettled?: () => void) => {
        calls.push({ uid, signal, update: g => onUpdate(g), settle: () => onSettled?.() });
        return new Promise<Game[]>(res => {
          resolveLocal = res;
        });
      },
    );
    let pending!: Promise<void>;
    await run(() => {
      pending = seen!.refreshGames();
    });
    await act(async () => {
      await seen!.setActiveGame('g2');
    });
    await act(async () => {
      resolveLocal([makeGame('g1'), makeGame('g2')]); // stored active id read as g1
      await pending;
    });
    expect(seen!.activeGame!.id).toBe('g2');
    r.unmount();
  });

  it('full reload: an unedited game that storage no longer has is dropped', async () => {
    const r = await mountSettled();
    mockLocal = [makeGame('g1')];
    await act(async () => {
      await seen!.refreshGames();
    });
    expect(seen!.games.map(g => g.id)).toEqual(['g1']);
    r.unmount();
  });

  it('a non-quiet load is unchanged: refreshGames still toggles loading', async () => {
    const r = await mountSettled();
    // Hold the load open: an immediate resolve batches true and false into one render.
    let resolveLoad!: (games: Game[]) => void;
    mockLoadGames.mockImplementationOnce(
      () => new Promise<Game[]>(res => {
        resolveLoad = res;
      }),
    );
    let pending!: Promise<void>;
    await run(() => {
      pending = seen!.refreshGames();
    });
    expect(seen!.loading).toBe(true);
    await act(async () => {
      resolveLoad([makeGame('g1'), makeGame('g2')]);
      await pending;
    });
    expect(seen!.loading).toBe(false);
    r.unmount();
  });
});
