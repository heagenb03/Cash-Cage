/**
 * Link-past-games offer on the saved-players screen.
 *
 * The screen itself cannot be rendered under jest (its top-level FlatList never returns, see
 * saved-players-payment-editor.test.tsx), so this drives the exported `offerLinkForNewPlayer`
 * (what `doCreate` calls after `savePlayer`) with the REAL `useLinkPastGames` hook behind a
 * probe, and mirrors that test's mock set for the module graph saved-players.tsx drags in.
 * Rename and payment edits call nothing: `offerLinkForNewPlayer` is only referenced from
 * `doCreate` (asserted against the source below).
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { Alert } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;
(global as any).document = { activeElement: null };

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: {
    View: require('react-native').View,
    ScrollView: require('react-native').ScrollView,
  },
  useAnimatedKeyboard: () => ({ height: { value: 0 } }),
  useAnimatedStyle: () => ({}),
  useAnimatedScrollHandler: () => () => {},
  useSharedValue: (initial: number) => ({ value: initial }),
  withTiming: (v: number) => v,
  runOnJS: (fn: any) => fn,
}));
jest.mock('react-native-gesture-handler', () => {
  const build = () => {
    const g: Record<string, any> = {};
    [
      'maxDuration', 'maxDistance', 'hitSlop', 'enabled',
      'onBegin', 'onEnd', 'onFinalize', 'requireExternalGestureToFail',
    ].forEach((m) => { g[m] = () => g; });
    return g;
  };
  return {
    GestureHandlerRootView: require('react-native').View,
    TouchableOpacity: require('react-native').TouchableOpacity,
    Gesture: { Tap: build },
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  };
});
jest.mock('react-native-purchases', () => ({
  __esModule: true,
  default: { configure: jest.fn(), setLogLevel: jest.fn(), getOfferings: jest.fn(), getCustomerInfo: jest.fn() },
  LOG_LEVEL: { DEBUG: 'DEBUG' },
}));
jest.mock('@/services/firebaseService', () => ({
  auth: {},
  db: {},
  firebaseSignOut: jest.fn(),
  createUserDocument: jest.fn(),
  setProSince: jest.fn(),
  saveSavedPlayersToFirestore: jest.fn(() => Promise.resolve()),
  fetchSavedPlayersFromFirestore: jest.fn(() => Promise.resolve({ players: [], tombstones: {} })),
  isFirestoreOfflineError: jest.fn(() => false),
}));
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'uid1' }, isPro: true }),
}));
jest.mock('@/contexts/CurrencyContext', () => ({ useCurrency: () => ({ currency: 'USD' }) }));
jest.mock('@/components/LinkPastGamesSheet', () => ({ __esModule: true, default: () => null }));

const mockGame = {
  games: [] as any[],
  loading: false,
  remoteSettled: true,
  linkPastEntries: jest.fn(),
  undoLinkPastEntries: jest.fn(),
};
jest.mock('@/contexts/GameContext', () => ({ useGame: () => mockGame }));

const mockSaved = { list: [] as any[] };
jest.mock('@/services/savedPlayersService', () => ({
  ...jest.requireActual('@/services/savedPlayersService'),
  getSavedPlayers: jest.fn(async () => mockSaved.list),
  getSavedPlayer: jest.fn(async (_u: string, name: string) =>
    mockSaved.list.find(p => p.name.toLowerCase() === name.toLowerCase())),
  getSavedPlayerById: jest.fn(async (_u: string, id: string) =>
    mockSaved.list.find(p => p.id === id)),
  hasMergedRemote: jest.fn(() => true),
  updateSavedPlayer: jest.fn(async () => true),
}));

import { offerLinkForNewPlayer } from '@/app/(tabs)/(profile)/saved-players';
import { useLinkPastGames, type UseLinkPastGames } from '@/hooks/useLinkPastGames';

const game = (id: string, players: any[]) => ({
  id,
  name: `Game ${id}`,
  date: new Date('2026-01-01'),
  createdAt: new Date('2026-01-01'),
  status: 'completed',
  players,
  transactions: [],
});

const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

let hook!: UseLinkPastGames;
function Probe() {
  hook = useLinkPastGames('uid1');
  return hook.sheet;
}

beforeEach(async () => {
  jest.clearAllMocks();
  alertSpy.mockImplementation(() => {});
  mockSaved.list = [{ id: 'legacy:mike', name: 'Mike' }];
  mockGame.games = [
    game('g1', [{ id: 'a', name: 'Mike' }]),
    game('g2', [{ id: 'b', name: 'mike' }]),
  ];
  await act(async () => {
    TestRenderer.create(<Probe />);
  });
});

describe('saved-players link offer', () => {
  it('creating a new saved player that matches unlinked entries shows the offer', async () => {
    await act(async () => {
      await offerLinkForNewPlayer('uid1', 'Mike', hook.offerAfterSave);
      await new Promise(r => setTimeout(r, 0));
    });
    const [title, message, buttons] = alertSpy.mock.calls[0] as any;
    expect(title).toBe('Link past games?');
    expect(message).toBe('Mike has 2 past games. Link them?');
    expect(buttons.map((b: any) => b.text)).toEqual(['Not now', 'Choose…', 'Link']);
  });

  it('shows nothing when the name matches no unlinked entry', async () => {
    mockSaved.list = [{ id: 'legacy:zed', name: 'Zed' }];
    await act(async () => {
      await offerLinkForNewPlayer('uid1', 'Zed', hook.offerAfterSave);
      await new Promise(r => setTimeout(r, 0));
    });
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('only doCreate triggers an offer, so renaming does not', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'saved-players.tsx'), 'utf8');
    const calls = src.match(/offerLinkForNewPlayer\(/g) ?? [];
    // One definition plus one call site, and the call sits inside doCreate.
    expect(calls).toHaveLength(2);
    const body = src.slice(src.indexOf('const doCreate'), src.indexOf('const handleAdd = '));
    expect(body).toContain('offerLinkForNewPlayer(uid, name, offerAfterSave)');
  });

  // The screen cannot render here, so the free-only cap triggers are pinned in the source.
  describe('saved-cap paywall is free-only', () => {
    const src = () => fs.readFileSync(path.join(__dirname, '..', 'saved-players.tsx'), 'utf8');

    it('handleAddPress sends a Pro user over the cap to the Alert, never the paywall', () => {
      const s = src();
      const body = s.slice(s.indexOf('const handleAddPress'), s.indexOf('// Create a distinct-named'));
      const proBranch = body.indexOf('else if (isPro)');
      expect(proBranch).toBeGreaterThan(-1);
      expect(body.indexOf('Alert.alert')).toBeGreaterThan(proBranch);
      expect(body.indexOf("setPaywallTrigger({ kind: 'savedCap' })")).toBeGreaterThan(body.indexOf('Alert.alert'));
    });

    it('the full-counter paywall tap only renders for non-Pro users', () => {
      const s = src();
      const at = s.indexOf("setPaywallTrigger({ kind: 'savedCap' })", s.indexOf('!isPro && !canAddMoreSavedPlayers'));
      expect(at).toBeGreaterThan(-1);
      expect(s.slice(at - 200, at)).toContain('onPress');
    });

    it('requirePro opens the bulk trigger only for a non-Pro user within the cap', () => {
      const s = src();
      expect(s).toContain("if (isPro || players.length > cap) action();");
      expect(s).toContain("setPaywallTrigger({ kind: 'bulk' })");
    });
  });
});
