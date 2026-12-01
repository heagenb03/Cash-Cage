/**
 * bug-576 at the SyncService level: loadGames runs through the REAL fetchGamesFromFirestore
 * (only the Firestore SDK is mocked), so an offline cache answer must neither merge nor
 * settle `remoteSettled`; the server snapshot does both.
 */
jest.mock('firebase/app', () => ({
  initializeApp: jest.fn(() => ({})),
  getApps: jest.fn(() => []),
}));
jest.mock('firebase/auth', () => ({
  initializeAuth: jest.fn(() => ({})),
  getAuth: jest.fn(() => ({})),
  getReactNativePersistence: jest.fn(() => ({})),
  GoogleAuthProvider: { credential: jest.fn() },
  OAuthProvider: jest.fn(),
  EmailAuthProvider: { credential: jest.fn() },
}));
jest.mock('firebase/firestore', () => ({
  initializeFirestore: jest.fn(() => ({})),
  memoryLocalCache: jest.fn(() => ({})),
  memoryEagerGarbageCollector: jest.fn(() => ({})),
  doc: jest.fn(() => ({})),
  collection: jest.fn(() => ({})),
  setDoc: jest.fn(() => Promise.resolve()),
  getDoc: jest.fn(),
  onSnapshot: jest.fn(),
  deleteDoc: jest.fn(() => Promise.resolve()),
  updateDoc: jest.fn(() => Promise.resolve()),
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

import AsyncStorage from '@react-native-async-storage/async-storage';
import { onSnapshot } from 'firebase/firestore';
import { SyncService } from '@/services/syncService';
import { Game } from '@/types/game';

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
async function flush() {
  for (let i = 0; i < 10; i++) await tick();
}

const gameDoc = (id: string) => ({
  data: () => ({
    id,
    name: id,
    date: new Date(0),
    status: 'completed',
    players: [],
    transactions: [],
    createdAt: new Date(0),
    syncedAt: new Date(1000),
  }),
});

function gamesListener() {
  const calls = (onSnapshot as jest.Mock).mock.calls;
  const call = calls[calls.length - 1];
  return call[2] as (snap: unknown) => void;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  (onSnapshot as jest.Mock).mockReset();
  (onSnapshot as jest.Mock).mockImplementation(() => jest.fn());
});

describe('SyncService.loadGames waits for a server snapshot (bug-576)', () => {
  it('an empty cache snapshot neither merges nor settles; the server snapshot does both', async () => {
    const onRemote = jest.fn<void, [Game[]]>();
    const onSettled = jest.fn();
    await SyncService.loadGames('u1', onRemote, undefined, onSettled);
    await flush();
    const next = gamesListener();

    next({ metadata: { fromCache: true }, docs: [] });
    await flush();
    expect(onRemote).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();

    next({ metadata: { fromCache: false }, docs: [gameDoc('g1')] });
    await flush();
    expect(onRemote).toHaveBeenCalledTimes(1);
    expect(onRemote.mock.calls[0][0].map(g => g.id)).toEqual(['g1']);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });
});
