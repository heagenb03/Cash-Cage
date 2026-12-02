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
jest.mock('@/services/storageService', () => ({
  StorageService: {
    clearAll: jest.fn(() => {
      mockClearAllDepths.push(mockLockDepth);
      return Promise.resolve();
    }),
    loadActiveGameId: jest.fn(() => Promise.resolve(null)),
    saveActiveGameId: jest.fn(() => Promise.resolve()),
  },
}));

const mockRestart = jest.fn(() => Promise.resolve());
jest.mock('@/services/firebaseService', () => ({ restartFirestoreNetwork: () => mockRestart() }));

let mockLockDepth = 0;
let mockClearAllDepths: number[] = [];
const order: string[] = [];
const loads: Array<{ uid: string | null; signal?: AbortSignal }> = [];
jest.mock('@/services/savedPlayersService', () => ({
  loadSavedPlayers: jest.fn(() => Promise.resolve([])),
}));
jest.mock('@/services/syncService', () => ({
  SyncService: {
    loadGames: jest.fn((uid: string | null, _onUpdate: unknown, signal?: AbortSignal) => {
      loads.push({ uid, signal });
      order.push('load');
      return Promise.resolve([]);
    }),
    clearPendingMutations: jest.fn(),
  },
  // Records entry/exit so a test can see what ran inside the lock.
  withStorageLock: jest.fn(async (op: () => Promise<unknown>) => {
    mockLockDepth += 1;
    try {
      return await op();
    } finally {
      mockLockDepth -= 1;
    }
  }),
}));

import { GameProvider, useGame } from '@/contexts/GameContext';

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

async function goOfflineThenOnline(r: TestRenderer.ReactTestRenderer) {
  mockOnline = false;
  await act(async () => {
    r.update(tree());
  });
  mockOnline = true;
  await act(async () => {
    r.update(tree());
  });
}

/** Makes the next restart hang until the returned function is called. */
function holdRestart(): () => void {
  let release!: () => void;
  mockRestart.mockImplementationOnce(() => new Promise<void>(res => { release = res; }));
  return () => release();
}

beforeEach(() => {
  jest.useFakeTimers();
  mockRestart.mockReset();
  mockRestart.mockImplementation(() => {
    order.push('restart');
    return Promise.resolve();
  });
  order.length = 0;
  loads.length = 0;
  mockLockDepth = 0;
  mockClearAllDepths = [];
  mockUser = { uid: 'u1' };
  mockOnline = true;
  seen = null;
});
afterEach(() => {
  jest.useRealTimers();
});

describe('GameContext load abort signal', () => {
  it('refreshGames passes the current abort signal', async () => {
    const r = await mount();
    const mountSignal = loads[loads.length - 1].signal;
    await act(async () => {
      await seen!.refreshGames();
    });
    const refreshed = loads[loads.length - 1];
    expect(refreshed.signal).toBeDefined();
    expect(refreshed.signal).toBe(mountSignal);
    expect(refreshed.signal!.aborted).toBe(false);
    r.unmount();
  });

  it('the reconnect reload passes the current abort signal', async () => {
    const r = await mount();
    const mountSignal = loads[loads.length - 1].signal;
    await goOfflineThenOnline(r);
    const before = loads.length;
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(loads.length).toBe(before + 1);
    const reconnect = loads[loads.length - 1];
    expect(reconnect.signal).toBeDefined();
    expect(reconnect.signal).toBe(mountSignal);
    r.unmount();
  });
});

describe('GameContext reconnect network restart', () => {
  it('the reconnect restarts the network before reloading', async () => {
    const r = await mount();
    await goOfflineThenOnline(r);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(order.slice(-2)).toEqual(['restart', 'load']);
    r.unmount();
  });

  it('a normal launch does not restart the network', async () => {
    const r = await mount();
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(mockRestart).not.toHaveBeenCalled();
    r.unmount();
  });

  it('uid switch during the restart loads nothing for the old uid', async () => {
    const r = await mount();
    const release = holdRestart();
    await goOfflineThenOnline(r);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(mockRestart).toHaveBeenCalledTimes(1);
    mockUser = { uid: 'u2' };
    await act(async () => {
      r.update(tree());
    });
    const afterSwitch = loads.length;
    await act(async () => {
      release();
    });
    expect(loads.slice(afterSwitch).filter(l => l.uid === 'u1')).toEqual([]);
    r.unmount();
  });

  it('unmount during the restart loads nothing', async () => {
    const r = await mount();
    const release = holdRestart();
    await goOfflineThenOnline(r);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(mockRestart).toHaveBeenCalledTimes(1);
    const before = loads.length;
    // Inside act so the unmount's effect cleanups (which abort the controller) run now.
    await act(async () => {
      r.unmount();
    });
    await act(async () => {
      release();
    });
    expect(loads.length).toBe(before);
  });
});

describe('GameContext user switch', () => {
  it('clears storage under the storage lock', async () => {
    const r = await mount();
    mockUser = { uid: 'u2' };
    await act(async () => {
      r.update(tree());
    });
    expect(mockClearAllDepths).toEqual([1]);
    r.unmount();
  });
});
