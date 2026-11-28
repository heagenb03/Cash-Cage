import AsyncStorage from '@react-native-async-storage/async-storage';

// Firebase SDK is initialized at module scope in firebaseService, so every
// firebase entry point must be mocked before the module is imported.
jest.mock('firebase/app', () => ({
  initializeApp: jest.fn(() => ({})),
  getApps: jest.fn(() => []),
}));
jest.mock('firebase/auth', () => ({
  initializeAuth: jest.fn(() => ({})),
  getAuth: jest.fn(() => ({})),
  getReactNativePersistence: jest.fn(() => ({})),
  GoogleAuthProvider: { credential: jest.fn(() => ({})) },
  OAuthProvider: jest.fn().mockImplementation(() => ({ credential: jest.fn(() => ({})) })),
  EmailAuthProvider: { credential: jest.fn() },
}));
jest.mock('firebase/firestore', () => ({
  initializeFirestore: jest.fn(() => ({})),
  memoryLocalCache: jest.fn(() => ({})),
  memoryEagerGarbageCollector: jest.fn(() => ({})),
  doc: jest.fn(),
  setDoc: jest.fn(),
  getDoc: jest.fn(),
  getDocs: jest.fn(),
  deleteDoc: jest.fn(),
  updateDoc: jest.fn(),
  collection: jest.fn(),
  serverTimestamp: jest.fn(),
  increment: jest.fn(),
  runTransaction: jest.fn(),
}));
jest.mock('firebase/functions', () => ({
  getFunctions: jest.fn(() => ({})),
  httpsCallable: jest.fn(),
}));
jest.mock('@/services/sharedGameService', () => ({
  deleteSharedGame: jest.fn(() => Promise.resolve()),
}));

import { Game } from '@/types/game';
import { StorageService } from '@/services/storageService';
import { deserializeFirestoreGame } from '@/services/firebaseService';
import { SyncService } from '@/services/syncService';

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: 'game1',
    name: 'Friday Night',
    date: new Date('2026-07-01T00:00:00Z'),
    status: 'completed',
    players: [],
    transactions: [],
    createdAt: new Date('2026-07-01T00:00:00Z'),
    ...overrides,
  };
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('Game.currency round trip', () => {
  it('currency survives local storage', async () => {
    await StorageService.saveGames([makeGame({ currency: 'JPY' })]);
    const [loaded] = await StorageService.loadGames();
    expect(loaded.currency).toBe('JPY');
  });

  it('currency survives the Firestore read', () => {
    const game = deserializeFirestoreGame({
      id: 'game1',
      name: 'Friday Night',
      date: '2026-07-01T00:00:00Z',
      status: 'completed',
      players: [],
      transactions: [],
      createdAt: '2026-07-01T00:00:00Z',
      currency: 'JPY',
    });
    expect(game.currency).toBe('JPY');
  });

  it('currency survives the sync merge', () => {
    const merge = (local: Game[], remote: Game[]): Game[] =>
      (SyncService as any).mergeGames(local, remote);

    // Remote is newer and wins wholesale.
    const remoteWins = merge(
      [makeGame({ syncedAt: new Date('2026-07-02T00:00:00Z') })],
      [makeGame({ currency: 'JPY', syncedAt: new Date('2026-07-03T00:00:00Z') })],
    );
    expect(remoteWins[0].currency).toBe('JPY');

    // Local is newer and wins; its own currency is kept.
    const localWins = merge(
      [makeGame({ currency: 'JPY', syncedAt: new Date('2026-07-03T00:00:00Z') })],
      [makeGame({ syncedAt: new Date('2026-07-02T00:00:00Z') })],
    );
    expect(localWins[0].currency).toBe('JPY');

    // Game present only on one side keeps its currency.
    expect(merge([], [makeGame({ currency: 'JPY' })])[0].currency).toBe('JPY');
    expect(merge([makeGame({ currency: 'JPY' })], [])[0].currency).toBe('JPY');
  });
});
