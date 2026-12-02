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
    clearAll: jest.fn(() => Promise.resolve()),
    loadActiveGameId: jest.fn(() => Promise.resolve(null)),
    saveActiveGameId: jest.fn(() => Promise.resolve()),
  },
}));
jest.mock('@/services/firebaseService', () => ({
  restartFirestoreNetwork: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/services/syncService', () => ({
  SyncService: {
    loadGames: jest.fn(() => Promise.resolve([])),
    clearPendingMutations: jest.fn(),
  },
  withStorageLock: (op: () => Promise<unknown>) => op(),
}));
jest.mock('@/services/savedPlayersService', () => ({
  loadSavedPlayers: jest.fn(() => Promise.resolve([])),
}));

import { GameProvider } from '@/contexts/GameContext';
import { loadSavedPlayers } from '@/services/savedPlayersService';

const mockLoad = loadSavedPlayers as jest.Mock;
const tree = () => (
  <GameProvider>
    <></>
  </GameProvider>
);

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(tree());
  });
  return r;
}
async function rerender(r: TestRenderer.ReactTestRenderer) {
  await act(async () => {
    r.update(tree());
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockLoad.mockClear();
  mockUser = null;
  mockOnline = true;
});
afterEach(() => {
  jest.useRealTimers();
});

describe('GameContext saved players sync', () => {
  it('loads saved players at startup for the signed-in uid', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(mockLoad).toHaveBeenCalledWith('u1', undefined, expect.any(AbortSignal));
    r.unmount();
  });

  it('reloads saved players on reconnect', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    mockOnline = false;
    await rerender(r);
    mockOnline = true;
    await rerender(r);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(mockLoad).toHaveBeenLastCalledWith('u1', undefined, expect.any(AbortSignal));
    r.unmount();
  });

  it('makes no call when signed out', async () => {
    const r = await mount();
    mockOnline = false;
    await rerender(r);
    mockOnline = true;
    await rerender(r);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(mockLoad).not.toHaveBeenCalled();
    r.unmount();
  });

  it('aborts the startup load when the uid changes', async () => {
    mockUser = { uid: 'u1' };
    const r = await mount();
    const signalA = mockLoad.mock.calls[0][2] as AbortSignal;
    mockUser = { uid: 'u2' };
    await rerender(r);
    expect(signalA.aborted).toBe(true);
    expect(mockLoad).toHaveBeenLastCalledWith('u2', undefined, expect.any(AbortSignal));
    r.unmount();
  });
});
