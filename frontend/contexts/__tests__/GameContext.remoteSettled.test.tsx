import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

let mockUser: { uid: string } | null = null;
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/contexts/NetworkContext', () => ({ useNetwork: () => ({ isOnline: true }) }));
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
jest.mock('@/services/storageService', () => ({
  StorageService: {
    clearAll: jest.fn(() => Promise.resolve()),
    loadActiveGameId: jest.fn(() => Promise.resolve(null)),
    saveActiveGameId: jest.fn(() => Promise.resolve()),
  },
}));

// Each loadGames call records its onRemoteSettled so the test decides when (if ever) the
// background merge "finishes".
const settlers: Array<{ uid: string | null; settle?: () => void; signal?: AbortSignal }> = [];
jest.mock('@/services/savedPlayersService', () => ({
  loadSavedPlayers: jest.fn(() => Promise.resolve([])),
}));
jest.mock('@/services/firebaseService', () => ({
  restartFirestoreNetwork: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/services/syncService', () => ({
  SyncService: {
    loadGames: jest.fn(
      (uid: string | null, _onUpdate: unknown, signal?: AbortSignal, settle?: () => void) => {
        settlers.push({ uid, settle, signal });
        return Promise.resolve([]);
      },
    ),
    clearPendingMutations: jest.fn(),
  },
  withStorageLock: (op: () => Promise<unknown>) => op(),
}));

import { GameProvider, useGame, REMOTE_SETTLE_TIMEOUT_MS } from '@/contexts/GameContext';

let seen: ReturnType<typeof useGame> | null = null;
function Probe() {
  seen = useGame();
  return null;
}
const tree = () => (
  <GameProvider>
    <Probe />
  </GameProvider>
);

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(tree());
  });
  return r;
}
async function setUser(r: TestRenderer.ReactTestRenderer, uid: string | null) {
  mockUser = uid ? { uid } : null;
  await act(async () => {
    r.update(tree());
  });
}
const lastFor = (uid: string) => [...settlers].reverse().find(s => s.uid === uid)!;

beforeEach(() => {
  jest.useFakeTimers();
  settlers.length = 0;
  mockUser = null;
  seen = null;
});
afterEach(() => {
  jest.useRealTimers();
});

describe('GameContext.remoteSettled', () => {
  it('false until onRemoteSettled fires', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    expect(seen!.remoteSettled).toBe(false);
    await act(async () => {
      lastFor('u1').settle!();
    });
    expect(seen!.remoteSettled).toBe(true);
    r.unmount();
  });

  it('settles after the timeout when the merge never reports', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    expect(seen!.remoteSettled).toBe(false);
    await act(async () => {
      jest.advanceTimersByTime(REMOTE_SETTLE_TIMEOUT_MS - 1);
    });
    expect(seen!.remoteSettled).toBe(false);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(seen!.remoteSettled).toBe(true);
    r.unmount();
  });

  it('reconnect does not reset remoteSettled', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    await act(async () => {
      lastFor('u1').settle!();
    });
    expect(seen!.remoteSettled).toBe(true);
    const before = settlers.length;
    await act(async () => {
      await seen!.refreshGames();
    });
    expect(settlers.length).toBe(before + 1);
    expect(seen!.remoteSettled).toBe(true);
    r.unmount();
  });

  it('a later load settles the flag when the first load never does', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    await act(async () => {
      await seen!.refreshGames();
    });
    expect(seen!.remoteSettled).toBe(false);
    await act(async () => {
      lastFor('u1').settle!();
    });
    expect(seen!.remoteSettled).toBe(true);
    r.unmount();
  });

  it('signed out is settled', async () => {
    mockUser = null;
    const r = await mount();
    expect(seen!.remoteSettled).toBe(true);
    r.unmount();
  });

  it('a user switch resets it and ignores the old uid settling late', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    const oldSettle = lastFor('u1').settle!;
    await act(async () => {
      oldSettle();
    });
    expect(seen!.remoteSettled).toBe(true);
    await setUser(r, 'u2');
    expect(seen!.remoteSettled).toBe(false);
    await act(async () => {
      oldSettle();
    });
    expect(seen!.remoteSettled).toBe(false);
    await act(async () => {
      lastFor('u2').settle!();
    });
    expect(seen!.remoteSettled).toBe(true);
    r.unmount();
  });

  it('loadedUid follows the local load', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    expect(seen!.loadedUid).toBe('u1');
    // Hold u2's local load open so the gap right after the switch is observable.
    let release!: () => void;
    const { SyncService } = require('@/services/syncService');
    (SyncService.loadGames as jest.Mock).mockImplementationOnce(
      (uid: string | null, _u: unknown, signal?: AbortSignal, settle?: () => void) => {
        settlers.push({ uid, settle, signal });
        return new Promise(res => {
          release = () => res([]);
        });
      },
    );
    await setUser(r, 'u2');
    expect(seen!.loadedUid).toBeNull();
    await act(async () => {
      release();
    });
    expect(seen!.loadedUid).toBe('u2');
    r.unmount();
  });

  it('loadedUid is set even when the local load throws', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { SyncService } = require('@/services/syncService');
    (SyncService.loadGames as jest.Mock).mockImplementationOnce(() =>
      Promise.reject(new Error('storage broke')),
    );
    mockUser = { uid: 'u1' };
    const r = await mount();
    expect(seen!.loadedUid).toBe('u1');
    err.mockRestore();
    r.unmount();
  });
});
