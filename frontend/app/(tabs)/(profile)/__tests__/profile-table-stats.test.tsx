/**
 * Profile integration for item B table stats: host tiles come from stored games,
 * Table records + Leaderboard render below them, and tapping a name opens the sheet.
 * PlayerStatsSheet is stubbed (react-native-web's Modal renders through a DOM portal under
 * jest, so toJSON() is null); the stub records its props.
 */
import React from 'react';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { resetNavLockForTests } from '@/utils/navLock';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;
(global as any).document = { activeElement: null };

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// react-native-web's Modal renders through a portal react-test-renderer cannot see;
// render its children inline while visible (the leaderboard sort menu uses one).
jest.mock('react-native-web/dist/exports/Modal', () => ({
  __esModule: true,
  default: (props: any) => (props.visible ? props.children : null),
}));
let mockWindowWidth = 411;
jest.mock('react-native-web/dist/exports/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWindowWidth, height: 800, scale: 1, fontScale: 1 }),
}));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: () => null,
  Svg: () => null,
  Path: () => null,
  Circle: () => null,
  Line: () => null,
}));
jest.mock('react-native-purchases', () => ({
  __esModule: true,
  default: { configure: jest.fn(), setLogLevel: jest.fn(), getOfferings: jest.fn(), getCustomerInfo: jest.fn() },
  LOG_LEVEL: { DEBUG: 'DEBUG' },
}));
const mockPaywallProps: any[] = [];
jest.mock('@/components/PaywallModal', () => ({
  __esModule: true,
  default: (props: any) => {
    mockPaywallProps.push(props);
    return null;
  },
}));

// Stub the chart: record its props and expose them as text plus a View-less callback.
const mockChartProps: any[] = [];
let mockChartMounts = 0;
jest.mock('@/components/TablePotChart', () => {
  const { Text } = require('react-native');
  const { useEffect } = require('react');
  return {
    __esModule: true,
    default: (props: any) => {
      useEffect(() => {
        mockChartMounts += 1;
      }, []);
      mockChartProps.push(props);
      return <Text>POTCHART</Text>;
    },
    TablePotChartPlaceholder: () => <Text>POTCHART_PLACEHOLDER</Text>,
  };
});

jest.mock('@/components/HudSectionHeader', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    // Renders what a header swap would change: centered/left, the action, and the right slot.
    default: ({
      label,
      onAction,
      centered,
      actionIcon,
      right,
    }: {
      label: string;
      onAction?: () => void;
      centered?: boolean;
      actionIcon?: string;
      right?: React.ReactNode | ((space: number | null) => React.ReactNode);
    }) => {
      // Like the real header before layout: a function slot gets null space.
      const slot = typeof right === 'function' ? right(null) : right;
      return (
      <>
        <Text
          onPress={onAction}
          testID={`hud:${label}`}
          accessibilityHint={centered ? 'centered' : 'left'}
          nativeID={actionIcon}
        >
          {label}
        </Text>
        {slot != null ? <View testID={`hud-right:${label}`}>{slot}</View> : null}
      </>
      );
    },
  };
});

const mockSheetProps: any[] = [];
jest.mock('@/components/PlayerStatsSheet', () => ({
  __esModule: true,
  default: (props: any) => {
    mockSheetProps.push(props);
    return null;
  },
}));

// The focus mock runs the callback once on mount and keeps it, so a test can
// simulate the tab regaining focus (previous cleanup first, as expo-router does).
const mockPush = jest.fn();
let mockFocusCb: (() => (() => void) | void) | null = null;
let mockFocusCleanup: (() => void) | void = undefined;
jest.mock('expo-router', () => {
  const R = require('react');
  return {
    useRouter: () => ({ push: mockPush }),
    useFocusEffect: (cb: () => (() => void) | void) => {
      mockFocusCb = cb;
      R.useEffect(() => {
        mockFocusCleanup = cb();
        return () => {
          if (typeof mockFocusCleanup === 'function') mockFocusCleanup();
        };
      }, [cb]); // like the real hook, re-runs when the callback identity changes
    },
  };
});

async function refocus() {
  await act(async () => {
    if (typeof mockFocusCleanup === 'function') mockFocusCleanup();
    mockFocusCleanup = mockFocusCb!();
  });
}

const mockAuth: any = {
  user: { uid: 'u1', displayName: 'Heagen', email: 'h@x.com' },
  userDoc: { totalGamesPlayed: 17, createdAt: new Date('2026-01-05') },
  accountCreatedAt: new Date('2026-01-05'),
  isPro: true,
  isTrialing: false,
  trialDaysRemaining: 0,
  tierKnown: true,
};
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));

const mockGame: any = { games: [], loading: false, remoteSettled: true };
// loadedUid follows the signed-in uid (a fully loaded context) unless a test pins it.
let mockLoadedUid: string | null | undefined;
jest.mock('@/contexts/GameContext', () => ({
  useGame: () => ({
    ...mockGame,
    loadedUid: mockLoadedUid === undefined ? mockAuth.user?.uid ?? null : mockLoadedUid,
  }),
}));
let mockOnline = true;
jest.mock('@/contexts/NetworkContext', () => ({ useNetwork: () => ({ isOnline: mockOnline }) }));

// Lets one test hand the page its records out of RECORD_ORDER.
let mockReverseRecords = false;
jest.mock('@/utils/tableStats', () => {
  const actual = jest.requireActual('@/utils/tableStats');
  return {
    ...actual,
    tableView: (...a: any[]) => {
      const v = actual.tableView(...a);
      return mockReverseRecords ? { ...v, records: [...v.records].reverse() } : v;
    },
  };
});

const mockCurrency: any = { currencyReady: true, currencySettled: true, currency: 'USD' };
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => {
    const { createCurrencyFormatters } = require('@/utils/currencyFormat');
    const f = createCurrencyFormatters(mockCurrency.currency);
    return {
      ...f,
      currency: mockCurrency.currency,
      currencyReady: mockCurrency.currencyReady,
      currencySettled: mockCurrency.currencySettled,
    };
  },
}));

// loadSavedPlayers(uid, onRemoteUpdate, signal): the local list comes from
// mockGetSaved; the remote callback and signal are kept so a test can fire it.
const mockGetSaved = jest.fn();
let mockRemote: { cb?: (list: any[]) => void; signal?: AbortSignal } = {};
jest.mock('@/services/savedPlayersService', () => ({
  getSavedPlayers: (...a: any[]) => mockGetSaved(...a),
  loadSavedPlayers: (uid: string, cb?: (list: any[]) => void, signal?: AbortSignal) => {
    mockRemote = { cb, signal };
    return mockGetSaved(uid);
  },
}));

import AccountScreen from '../index';
import { StatTileGrid } from '@/components/StatTile';
import TableRecordsBoard from '@/components/TableRecordsBoard';

// AsyncStorage.getItem is a jest.fn in the mapped mock. Keep its implementation
// so a test can override it and still pass other keys through.
const getItemMock = AsyncStorage.getItem as jest.Mock;
const realGetItem = getItemMock.getMockImplementation()!;

function texts(node: any, out: string[] = []): string[] {
  if (node == null) return out;
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((n) => texts(n, out));
    return out;
  }
  texts(node.children, out);
  return out;
}

function mkGame(
  id: string,
  day: number,
  rows: { pid: string; saved?: string; buyin: number; cashout: number }[],
  currency?: string,
): any {
  const transactions: any[] = [];
  rows.forEach((r) => {
    transactions.push({ id: `${id}-${r.pid}-b`, playerId: r.pid, type: 'buyin', amount: r.buyin, timestamp: new Date(2026, 0, day) });
    if (r.cashout > 0) {
      transactions.push({ id: `${id}-${r.pid}-c`, playerId: r.pid, type: 'cashout', amount: r.cashout, timestamp: new Date(2026, 0, day) });
    }
  });
  return {
    id,
    name: id,
    date: new Date(2026, 0, day),
    createdAt: new Date(2026, 0, day),
    status: 'completed',
    currency,
    players: rows.map((r) => ({ id: r.pid, name: r.pid, savedPlayerId: r.saved })),
    transactions,
  };
}

const alexGame = (id: string, day: number, currency?: string) =>
  mkGame(
    id,
    day,
    [
      { pid: 'a', saved: 's1', buyin: 20, cashout: 50 },
      { pid: 'b', saved: 's2', buyin: 30, cashout: 0 },
    ],
    currency,
  );

async function render(): Promise<ReactTestRenderer> {
  let r!: ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<AccountScreen />);
  });
  return r;
}

const SAVED = [
  { id: 's1', name: 'Alex' },
  { id: 's2', name: 'Sam' },
];

beforeEach(async () => {
  getItemMock.mockImplementation(realGetItem);
  await AsyncStorage.clear();
  mockSheetProps.length = 0;
  mockChartProps.length = 0;
  mockChartMounts = 0;
  mockWindowWidth = 411;
  mockPaywallProps.length = 0;
  mockPush.mockClear();
  resetNavLockForTests();
  mockAuth.isPro = true;
  mockAuth.isTrialing = false;
  mockAuth.tierKnown = true;
  mockGame.games = [];
  mockGame.loading = false;
  mockLoadedUid = undefined;
  mockCurrency.currencyReady = true;
  mockCurrency.currencySettled = true;
  mockCurrency.currency = 'USD';
  mockRemote = {};
  mockOnline = true;
  mockReverseRecords = false;
  mockGetSaved.mockReset();
  mockGetSaved.mockResolvedValue(SAVED);
});

describe('profile table stats', () => {
  it('loading shows dashes, never zero', async () => {
    mockGame.loading = true;
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('Loading your table…');
    expect(t).not.toContain('0');
    expect(t).not.toContain('$0');
    expect(t).not.toContain('$0.00');
    expect(t.filter((s) => s === '—').length).toBeGreaterThanOrEqual(3);
  });

  it('getSavedPlayers rejection ends loading', async () => {
    mockGetSaved.mockRejectedValue(new Error('offline'));
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('Save players when you add them to a game to start their records.');
    expect(t).not.toContain('Loading your table…');
  });

  it('host stats come from games, not userDoc', async () => {
    mockGame.games = Array.from({ length: 8 }, (_, i) => alexGame(`g${i}`, i + 1));
    const r = await render();
    const t = texts(r.toJSON());
    expect(t[t.indexOf('AVG TABLE') + 1]).toBe('2.0');
    expect(t).not.toContain('17');
  });

  it('records and leaderboard render for saved players', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('Table records');
    expect(t).toContain('Leaderboard');
    expect(t).toContain('Alex');
    expect(t).toContain('Sam');
    expect(t).toContain('BIGGEST NIGHT');
  });

  it('tapping a leaderboard name opens the sheet', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    const r = await render();
    const press = r.root
      .findAllByType(Pressable)
      .find((p) => p.props.accessibilityLabel === 'Alex stats, rank 1');
    expect(press).toBeDefined();
    await act(async () => {
      press!.props.onPress();
    });
    const last = mockSheetProps[mockSheetProps.length - 1];
    expect(last.visible).toBe(true);
    expect(last.name).toBe('Alex');
    expect(last.stats.games).toBe(2);
  });

  it('skipped games line', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('e1', 2, 'EUR'), alexGame('e2', 3, 'EUR')];
    const r = await render();
    expect(texts(r.toJSON()).join(' ')).toContain('2 games in EUR not included');
  });

  it('deleting a saved player removes them but keeps host totals', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    const r = await render();
    expect(texts(r.toJSON())).toContain('Sam');
    await act(async () => {
      r.unmount();
    });
    mockGetSaved.mockResolvedValue([{ id: 's1', name: 'Alex' }]);
    const r2 = await render();
    const t = texts(r2.toJSON());
    expect(t).not.toContain('Sam');
    expect(t).toContain('Alex');
    expect(t[t.indexOf('AVG TABLE') + 1]).toBe('2.0');
  });

  // --- I1: the saved-players list also pulls from Firestore -----------------

  it('a remote saved-players update after the local read replaces the list (fresh install)', async () => {
    mockGame.games = [alexGame('g1', 1)];
    mockGetSaved.mockResolvedValue([]); // nothing local yet on a new device
    const r = await render();
    expect(texts(r.toJSON())).toContain('Save players when you add them to a game to start their records.');
    expect(mockRemote.cb).toBeDefined();
    await act(async () => {
      mockRemote.cb!(SAVED);
    });
    const t = texts(r.toJSON());
    expect(t).toContain('Alex');
    expect(t).toContain('Leaderboard');
  });

  it('refreshes the saved list when the tab regains focus', async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(texts(r.toJSON())).toContain('Sam');
    mockGetSaved.mockResolvedValue([{ id: 's1', name: 'Alex' }]);
    await refocus();
    const t = texts(r.toJSON());
    expect(t).not.toContain('Sam');
    expect(t).toContain('Alex');
  });

  it('reloads saved players when the device comes back online while on the tab', async () => {
    mockGame.games = [alexGame('g1', 1)];
    mockOnline = false;
    mockGetSaved.mockResolvedValue([]); // nothing local, remote unreachable
    const r = await render();
    expect(texts(r.toJSON())).toContain('Save players when you add them to a game to start their records.');
    mockOnline = true;
    mockGetSaved.mockResolvedValue(SAVED);
    await act(async () => {
      r.update(<AccountScreen />);
    });
    const t = texts(r.toJSON());
    expect(t).toContain('Alex');
    expect(t).toContain('Leaderboard');
  });

  it('a remote update for a blurred focus is aborted and ignored', async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const stale = mockRemote;
    mockGetSaved.mockResolvedValue([{ id: 's1', name: 'Alex' }]);
    await refocus();
    expect(stale.signal?.aborted).toBe(true);
    await act(async () => {
      stale.cb!(SAVED);
    });
    expect(texts(r.toJSON())).not.toContain('Sam');
  });

  // --- I2 / M3: no games in the account currency ------------------------------

  it('every game in another currency: says so, and shows the skipped line', async () => {
    mockGame.games = [alexGame('e1', 1, 'EUR'), alexGame('e2', 2, 'EUR')];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('No games in USD yet.');
    expect(t).toContain('2 games in EUR not included');
    expect(t).not.toContain('Save players when you add them to a game to start their records.');
  });

  it('account-currency games but no saved players: save-players line plus the skipped line', async () => {
    mockGame.games = [
      mkGame('g1', 1, [{ pid: 'x', buyin: 20, cashout: 20 }]),
      alexGame('e1', 2, 'EUR'),
    ];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('Save players when you add them to a game to start their records.');
    expect(t).not.toContain('No games in USD yet.');
    expect(t).toContain('1 game in EUR not included');
  });

  it('only other-currency games on the account: all three tiles show a dash', async () => {
    mockGame.games = [alexGame('e1', 1, 'EUR')];
    const r = await render();
    const t = texts(r.toJSON());
    ['AVG TABLE', 'AVG BUY-IN', 'GAMES / MONTH'].forEach((l) => expect(t[t.indexOf(l) + 1]).toBe('—'));
    expect(t).not.toContain('$0');
  });

  // --- I4: profile gate --------------------------------------------------------

  it('offline new device: currency not ready but settled still shows the table', async () => {
    mockCurrency.currencyReady = false;
    mockCurrency.currencySettled = true;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).not.toContain('Loading your table…');
    expect(t).toContain('Alex');
  });

  it('waits while currency is neither ready nor settled', async () => {
    mockCurrency.currencyReady = false;
    mockCurrency.currencySettled = false;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(texts(r.toJSON())).toContain('Loading your table…');
  });
});

describe('account layout', () => {
  afterEach(() => {
    mockAuth.isPro = true;
    mockAuth.isTrialing = false;
    mockAuth.userDoc = { totalGamesPlayed: 17, createdAt: new Date('2026-01-05') };
  });

  it('no name or email block', async () => {
    mockAuth.user = { uid: 'u1', displayName: 'Heagen', email: 'h@x.com' };
    mockAuth.userDoc = { displayName: 'Heagen', email: 'h@x.com', createdAt: new Date('2026-01-05') };
    const r = await render();
    const t = texts(r.toJSON());
    expect(t.some((s) => s.includes('Heagen'))).toBe(false);
    expect(t.some((s) => s.includes('h@x.com'))).toBe(false);
  });

  it('paid Pro shows no membership row', async () => {
    mockAuth.isPro = true;
    mockAuth.isTrialing = false;
    mockAuth.userDoc = { proSince: new Date('2026-02-01'), createdAt: new Date('2026-01-05') };
    const r = await render();
    expect(texts(r.toJSON()).some((s) => s.startsWith('Pro member'))).toBe(false);
  });

  it('the three new tile labels render and the old ones are gone', async () => {
    const r = await render();
    const t = texts(r.toJSON());
    ['AVG TABLE', 'AVG BUY-IN', 'GAMES / MONTH'].forEach((l) => expect(t).toContain(l));
    ['GAMES', 'TRACKED', 'PLAYERS', 'BIGGEST POT', 'AVG POT', 'HOSTING SINCE', 'Stats'].forEach((l) =>
      expect(t).not.toContain(l),
    );
  });

  it('one game two years back reads <0.1', async () => {
    jest.useFakeTimers({
      now: new Date(2026, 2, 15),
      doNotFake: [
        'nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval',
        'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame',
        'requestIdleCallback', 'cancelIdleCallback', 'performance', 'hrtime', 'queueMicrotask',
      ],
    });
    try {
      const old = new Date(2024, 3, 1);
      mockGame.games = [{ ...alexGame('g1', 1), date: old, createdAt: old }];
      const r = await render();
      const t = texts(r.toJSON());
      expect(t[t.indexOf('GAMES / MONTH') + 1]).toBe('<0.1');
    } finally {
      jest.useRealTimers();
    }
  });

  it('tile values come from the fixture games', async () => {
    // 4 games in Jan 2026, 2 seats each, pot 50 each: 8 seats, 200 bought in.
    // Clock pinned to Mar 2026 (Jan..Mar = 3 months): 4 games / 3 months = 1.3.
    // Only Date is faked so async rendering keeps working.
    jest.useFakeTimers({
      now: new Date(2026, 2, 15),
      doNotFake: [
        'nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval',
        'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame',
        'requestIdleCallback', 'cancelIdleCallback', 'performance', 'hrtime', 'queueMicrotask',
      ],
    });
    try {
      mockGame.games = [1, 2, 3, 4].map((d) => alexGame(`g${d}`, d));
      const r = await render();
      const t = texts(r.toJSON());
      expect(t[t.indexOf('AVG TABLE') + 1]).toBe('2.0');
      expect(t[t.indexOf('AVG BUY-IN') + 1]).toBe('$25.00');
      expect(t[t.indexOf('GAMES / MONTH') + 1]).toBe('1.3');
    } finally {
      jest.useRealTimers();
    }
  });

  it('all three tiles show a dash while not ready', async () => {
    mockGame.loading = true;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const t = texts(r.toJSON());
    ['AVG TABLE', 'AVG BUY-IN', 'GAMES / MONTH'].forEach((l) => expect(t[t.indexOf(l) + 1]).toBe('—'));
  });

  it('keeps a 12pt gap below the tile grid', async () => {
    const r = await render();
    const { StyleSheet } = require('react-native');
    const wrap = r.root.findAll((n: any) => n.props.testID === 'stat-tile-grid-wrap')[0];
    expect(StyleSheet.flatten(wrap.props.style).marginBottom).toBe(12);
  });

  it('tile values use SpaceMono and labels do not', async () => {
    const r = await render();
    const { Text, StyleSheet } = require('react-native');
    const label: any = r.root.findAll((n: any) => n.type === Text && n.props.children === 'AVG TABLE')[0];
    let tile: any = label.parent;
    while (tile.findAll((n: any) => n.type === Text).length < 2) tile = tile.parent;
    const tileTexts = tile.findAll((n: any) => n.type === Text);
    expect(tileTexts.length).toBeGreaterThan(1);
    const fam = (t: any) => (StyleSheet.flatten(t.props.style) || {}).fontFamily;
    expect(fam(tileTexts[0])).toBeUndefined();
    expect(fam(tileTexts[1])).toBe('SpaceMono');
    expect([undefined, 'normal', '400']).toContain((StyleSheet.flatten(tileTexts[1].props.style) || {}).fontWeight);
  });

  it('tile labels never scale and truncate instead', async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const { Text } = require('react-native');
    ['AVG TABLE', 'GAMES / MONTH'].forEach((label) => {
      const node = r.root.findAll((n: any) => n.type === Text && n.props.children === label)[0];
      expect(node.props.adjustsFontSizeToFit).toBeFalsy();
      expect(node.props.numberOfLines).toBe(1);
    });
  });

  it('free still shows the upgrade card', async () => {
    mockAuth.isPro = false;
    mockAuth.isTrialing = false;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('CASH CAGE PRO');
    expect(t).toContain('Every stat from your 1 game');
    expect(t).toContain('Higher limits, records, streaks and CSV export');
    expect(t).not.toContain('Upgrade Now');
    expect(t).not.toContain('Unlimited history · 50 players per game · 200 saved');
  });

  it('free and not ready: headline has no count', async () => {
    mockAuth.isPro = false;
    mockAuth.isTrialing = false;
    mockCurrency.currencyReady = false;
    mockCurrency.currencySettled = false;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('Every stat, every game');
    expect(t.some((x) => /Every stat from your/.test(String(x)))).toBe(false);
  });

  it('trialing still shows the trial card', async () => {
    mockAuth.isPro = true;
    mockAuth.isTrialing = true;
    mockAuth.trialDaysRemaining = 3;
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('PRO TRIAL');
    expect(t).toContain('3 days left');
    expect(t).toContain('Keep every stat and the higher limits');
    expect(t).not.toContain('Upgrade to keep Pro');
  });

  it('card tap opens the general paywall', async () => {
    mockAuth.isPro = false;
    mockAuth.isTrialing = false;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const { TouchableOpacity } = require('react-native');
    const card = r.root
      .findAllByType(TouchableOpacity)
      .find((n: any) => String(n.props.accessibilityLabel ?? '').startsWith('Cash Cage Pro, '))!;
    expect(card).toBeDefined();
    await act(async () => {
      card.props.onPress();
    });
    const p = mockPaywallProps[mockPaywallProps.length - 1];
    expect(p.visible).toBe(true);
    expect(p.trigger).toBeUndefined();
  });
});

// --- Section previews ---------------------------------------------------------

// The retired per-account key; nothing may read it any more.
const LEGACY_KEY_PREFIX = 'cc.accountSectionsExpanded';
const RECORD_LABEL_SET = new Set([
  'BIGGEST NIGHT',
  'WORST NIGHT',
  'UP THE MOST',
  'DOWN THE MOST',
  'MOST GAMES',
  'HOT STREAK',
  'COLD STREAK',
  'BIGGEST BUY-IN',
  'SHARPEST',
]);

/** Record card labels in render order. */
function recordCardLabels(r: ReactTestRenderer): string[] {
  return texts(r.toJSON()).filter((s) => RECORD_LABEL_SET.has(s));
}

/** The show-all link whose a11y label ends with the section noun. */
function findLink(r: ReactTestRenderer, noun: string) {
  return r.root
    .findAllByType(Pressable)
    .find(
      (p) =>
        typeof p.props.accessibilityLabel === 'string' &&
        /^Show (all \d+|fewer) /.test(p.props.accessibilityLabel) &&
        p.props.accessibilityLabel.endsWith(noun),
    );
}

async function press(node: any) {
  expect(node).toBeDefined();
  await act(async () => {
    node.props.onPress();
  });
}

function leaderboardRowCount(r: ReactTestRenderer): number {
  return r.root
    .findAllByType(Pressable)
    .filter((p) => / stats, rank \d+$/.test(p.props.accessibilityLabel ?? '')).length;
}

/** n saved players p1..pn in one game, each with a distinct net so ranks are stable. */
function nPlayers(n: number) {
  const saved = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}` }));
  const game = mkGame(
    'g1',
    1,
    saved.map((sp, i) => ({ pid: sp.id, saved: sp.id, buyin: 100, cashout: 100 + (n - i) * 10 })),
  );
  return { saved, game };
}

/** Every record the table would show, read with records expanded. */
async function fullRecordCount(): Promise<number> {
  const r = await render();
  await press(findLink(r, 'table records'));
  const n = recordCardLabels(r).length;
  await act(async () => {
    r.unmount();
  });
  return n;
}

describe('section previews', () => {
  it('both account headers are centered with no action; only Leaderboard has a right-slot sort control', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    const r = await render();
    ['Table records', 'Leaderboard'].forEach((label) => {
      const [h] = r.root.findAll((n: any) => n.props.testID === `hud:${label}`);
      expect(h).toBeDefined();
      expect(h.props.accessibilityHint).toBe('centered');
      expect(h.props.onPress).toBeUndefined();
      expect(h.props.nativeID).toBeUndefined();
      const slot = r.root.findAll((n: any) => n.props.testID === `hud-right:${label}`);
      expect(slot.length > 0).toBe(label === 'Leaderboard');
    });
  });

  it('records preview shows the first 3 in RECORD_ORDER and Show all N', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    const total = await fullRecordCount();
    expect(total).toBeGreaterThan(3);
    const r = await render();
    expect(recordCardLabels(r)).toEqual(['BIGGEST NIGHT', 'WORST NIGHT', 'UP THE MOST']);
    expect(texts(r.toJSON())).toContain(`Show all ${total}`);
    const link = findLink(r, 'table records');
    expect(link?.props.accessibilityLabel).toBe(`Show all ${total} table records`);
    expect(link?.props.accessibilityRole).toBe('button');
    expect(link?.props.accessibilityState).toEqual({ expanded: false });
  });

  it('Show all expands records, Show fewer collapses', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    const total = await fullRecordCount();
    const r = await render();
    await press(findLink(r, 'table records'));
    expect(recordCardLabels(r)).toHaveLength(total);
    expect(texts(r.toJSON())).toContain('Show fewer');
    const link = findLink(r, 'table records');
    expect(link?.props.accessibilityLabel).toBe('Show fewer table records');
    expect(link?.props.accessibilityState).toEqual({ expanded: true });
    await press(link);
    expect(recordCardLabels(r)).toHaveLength(3);
  });

  it('leaderboard shows top 5, Show all 6, Show fewer, and holds across a refocus', async () => {
    const { saved, game } = nPlayers(6);
    mockGetSaved.mockResolvedValue(saved);
    mockGame.games = [game];
    const r = await render();
    expect(leaderboardRowCount(r)).toBe(5);
    expect(texts(r.toJSON())).toContain('Show all 6');
    expect(findLink(r, 'leaderboard players')?.props.accessibilityLabel).toBe(
      'Show all 6 leaderboard players',
    );
    await press(findLink(r, 'leaderboard players'));
    expect(leaderboardRowCount(r)).toBe(6);
    expect(texts(r.toJSON())).toContain('Show fewer');
    await refocus();
    expect(leaderboardRowCount(r)).toBe(6);
    await press(findLink(r, 'leaderboard players'));
    expect(leaderboardRowCount(r)).toBe(5);
  });

  it('sections start at the preview on mount', async () => {
    const { saved, game } = nPlayers(6); // 4 records, 6 players
    mockGetSaved.mockResolvedValue(saved);
    mockGame.games = [game];
    const r = await render();
    expect(recordCardLabels(r)).toHaveLength(3);
    expect(leaderboardRowCount(r)).toBe(5);
    expect(findLink(r, 'table records')?.props.accessibilityState).toEqual({ expanded: false });
    expect(findLink(r, 'leaderboard players')?.props.accessibilityState).toEqual({
      expanded: false,
    });
  });

  it('a uid change resets both sections to the preview', async () => {
    const { saved, game } = nPlayers(6);
    mockGetSaved.mockResolvedValue(saved);
    mockGame.games = [game];
    const r = await render();
    await press(findLink(r, 'table records'));
    await press(findLink(r, 'leaderboard players'));
    expect(recordCardLabels(r)).toHaveLength(4);
    expect(leaderboardRowCount(r)).toBe(6);
    mockAuth.user = { uid: 'u2', email: 'b@x.com' };
    try {
      await act(async () => {
        r.update(<AccountScreen />);
      });
      expect(recordCardLabels(r)).toHaveLength(3);
      expect(leaderboardRowCount(r)).toBe(5);
    } finally {
      mockAuth.user = { uid: 'u1', email: 'h@x.com' };
    }
  });

  it('never reads the retired cc.accountSectionsExpanded key', async () => {
    const { saved, game } = nPlayers(6);
    mockGetSaved.mockResolvedValue(saved);
    mockGame.games = [game];
    await AsyncStorage.setItem('cc.accountSectionsExpanded:u1', '{"records":true,"leaderboard":true}');
    getItemMock.mockClear();
    const r = await render();
    await press(findLink(r, 'table records'));
    expect(recordCardLabels(r)).toHaveLength(4);
    const keys = getItemMock.mock.calls.map((c) => String(c[0]));
    expect(keys.some((k) => k.startsWith(LEGACY_KEY_PREFIX))).toBe(false);
    // The stored "expanded" value is ignored: a fresh mount is at the preview.
    const r2 = await render();
    expect(recordCardLabels(r2)).toHaveLength(3);
  });

  it('exactly 5 rows has no link', async () => {
    const { saved, game } = nPlayers(5);
    mockGetSaved.mockResolvedValue(saved);
    mockGame.games = [game];
    const r = await render();
    expect(leaderboardRowCount(r)).toBe(5);
    expect(findLink(r, 'leaderboard players')).toBeUndefined();
    expect(texts(r.toJSON())).not.toContain('Show all 5');
  });

  it('exactly 3 records has no link', async () => {
    // One player, no buy-in, up 30: biggest night, up the most, most games.
    mockGetSaved.mockResolvedValue([{ id: 's1', name: 'Alex' }]);
    mockGame.games = [mkGame('g1', 1, [{ pid: 'a', saved: 's1', buyin: 0, cashout: 30 }])];
    const r = await render();
    expect(recordCardLabels(r)).toHaveLength(3);
    expect(findLink(r, 'table records')).toBeUndefined();
    expect(texts(r.toJSON())).not.toContain('Show all 3');
  });

  it('records arrive out of RECORD_ORDER and the preview still shows the first 3 in RECORD_ORDER', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    mockReverseRecords = true;
    const r = await render();
    expect(recordCardLabels(r)).toEqual(['BIGGEST NIGHT', 'WORST NIGHT', 'UP THE MOST']);
  });

  it('leaderboard shrinking from 6 to 4 entries while expanded shows all 4 and no Show all / Show fewer link', async () => {
    const six = nPlayers(6);
    mockGetSaved.mockResolvedValue(six.saved);
    mockGame.games = [six.game];
    const r = await render();
    await press(findLink(r, 'leaderboard players'));
    expect(leaderboardRowCount(r)).toBe(6);
    expect(findLink(r, 'leaderboard players')?.props.accessibilityLabel).toBe(
      'Show fewer leaderboard players',
    );
    mockGame.games = [
      mkGame(
        'g2',
        2,
        six.saved
          .slice(0, 4)
          .map((sp, i) => ({ pid: sp.id, saved: sp.id, buyin: 100, cashout: 100 + (4 - i) * 10 })),
      ),
    ];
    await act(async () => {
      r.update(<AccountScreen />);
    });
    expect(leaderboardRowCount(r)).toBe(4);
    expect(findLink(r, 'leaderboard players')).toBeUndefined();
    const t = texts(r.toJSON());
    expect(t).not.toContain('Show fewer');
  });

  it('no emoji on records', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)]; // Alex: 2 wins in a row, active
    const r = await render();
    await press(findLink(r, 'table records'));
    const t = texts(r.toJSON());
    expect(t).toContain('HOT STREAK');
    expect(t.some((s) => /\p{Extended_Pictographic}/u.test(s))).toBe(false);
  });
});

// --- Leaderboard sort ----------------------------------------------------------

/** The first rendered node with this testID that has an onPress. */
function byTestId(r: ReactTestRenderer, id: string) {
  return r.root.findAll((n: any) => n.props.testID === id && typeof n.props.onPress === 'function')[0];
}

/** Leaderboard row names in render order, read from the row a11y labels. */
function boardNames(r: ReactTestRenderer): string[] {
  return r.root
    .findAllByType(Pressable)
    .map((p) => /^(.*) stats, rank \d+$/.exec(p.props.accessibilityLabel ?? '')?.[1])
    .filter((n): n is string => n != null);
}

/** 6 players whose name order is the reverse of their net order. */
function reversedNames() {
  const names = ['Fay', 'Eli', 'Dee', 'Cal', 'Bea', 'Ann'];
  const saved = names.map((name, i) => ({ id: `p${i + 1}`, name }));
  const game = mkGame(
    'g1',
    1,
    saved.map((sp, i) => ({ pid: sp.id, saved: sp.id, buyin: 100, cashout: 100 + (6 - i) * 10 })),
  );
  return { saved, game };
}

describe('leaderboard sort', () => {
  it('sort control shows with two leaderboard players, reading Net', async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(byTestId(r, 'leaderboard-sort')).toBeDefined();
    expect(texts(r.toJSON())).toContain('Net');
  });

  it('sort control is hidden with one leaderboard player', async () => {
    mockGetSaved.mockResolvedValue([{ id: 's1', name: 'Alex' }]);
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(boardNames(r)).toEqual(['Alex']);
    expect(byTestId(r, 'leaderboard-sort')).toBeUndefined();
  });

  it('free account still gets the chart, the leaderboard, the sort control and Show all', async () => {
    mockAuth.isPro = false;
    const { saved, game } = reversedNames();
    mockGetSaved.mockResolvedValue(saved);
    mockGame.games = [game];
    const r = await render();
    expect(texts(r.toJSON())).toContain('POTCHART');
    expect(byTestId(r, 'leaderboard-sort')).toBeDefined();
    expect(boardNames(r)).toHaveLength(5);
    expect(findLink(r, 'leaderboard players')).toBeDefined();
  });

  it('choosing Name reorders the preview to the first 5 by name, and Show all still expands', async () => {
    const { saved, game } = reversedNames();
    mockGetSaved.mockResolvedValue(saved);
    mockGame.games = [game];
    const r = await render();
    expect(boardNames(r)).toEqual(['Fay', 'Eli', 'Dee', 'Cal', 'Bea']);
    expect(byTestId(r, 'leaderboard-sort-name')).toBeUndefined(); // menu closed
    await press(byTestId(r, 'leaderboard-sort'));
    await press(byTestId(r, 'leaderboard-sort-name'));
    expect(byTestId(r, 'leaderboard-sort-name')).toBeUndefined(); // closed on pick
    expect(boardNames(r)).toEqual(['Ann', 'Bea', 'Cal', 'Dee', 'Eli']);
    expect(texts(r.toJSON())).toContain('Name');
    // Ranks still follow net: Ann is last by net.
    expect(
      r.root.findAllByType(Pressable).some((p) => p.props.accessibilityLabel === 'Ann stats, rank 6'),
    ).toBe(true);
    await press(findLink(r, 'leaderboard players'));
    expect(boardNames(r)).toEqual(['Ann', 'Bea', 'Cal', 'Dee', 'Eli', 'Fay']);
  });

  it('sort resets to Net after a uid change', async () => {
    const { saved, game } = reversedNames();
    mockGetSaved.mockResolvedValue(saved);
    mockGame.games = [game];
    const r = await render();
    await press(byTestId(r, 'leaderboard-sort'));
    await press(byTestId(r, 'leaderboard-sort-name'));
    expect(boardNames(r)[0]).toBe('Ann');
    mockAuth.user = { uid: 'u2', email: 'b@x.com' };
    try {
      await act(async () => {
        r.update(<AccountScreen />);
      });
      expect(boardNames(r)).toEqual(['Fay', 'Eli', 'Dee', 'Cal', 'Bea']);
      expect(texts(r.toJSON())).toContain('Net');
    } finally {
      mockAuth.user = { uid: 'u1', email: 'h@x.com' };
    }
  });
});

describe('Account pot chart', () => {
  const lastChart = () => mockChartProps[mockChartProps.length - 1];

  it('the chart renders above the stat tiles and below the upgrade card', async () => {
    mockAuth.isPro = false;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const t = texts(r.toJSON());
    const up = t.indexOf('CASH CAGE PRO');
    const chart = t.indexOf('POTCHART');
    const stats = t.indexOf('AVG TABLE');
    expect(up).toBeGreaterThanOrEqual(0);
    expect(chart).toBeGreaterThan(up);
    expect(stats).toBeGreaterThan(chart);
  });

  it('a reload of the same account keeps the chart mounted (range and selection survive)', async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(mockChartMounts).toBe(1);
    mockGame.loading = true;
    await act(async () => {
      r.update(<AccountScreen />);
    });
    expect(texts(r.toJSON())).toContain('POTCHART');
    mockGame.loading = false;
    await act(async () => {
      r.update(<AccountScreen />);
    });
    expect(texts(r.toJSON())).toContain('POTCHART');
    expect(mockChartMounts).toBe(1);
  });

  it("A to B with A's values still in context shows dashes", async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(texts(r.toJSON())).toContain('POTCHART');
    const prevUser = mockAuth.user;
    try {
      // GameContext has not reset yet: A's games, A's loadedUid, then its load flips.
      mockAuth.user = { ...prevUser, uid: 'u2' };
      mockLoadedUid = 'u1';
      await act(async () => {
        r.update(<AccountScreen />);
      });
      mockGame.loading = true;
      await act(async () => {
        r.update(<AccountScreen />);
      });
      const t = texts(r.toJSON());
      expect(t).toContain('Loading your table…');
      expect(t).not.toContain('POTCHART');
      expect(t.filter((s) => s === '—').length).toBeGreaterThanOrEqual(3);
    } finally {
      mockAuth.user = prevUser;
    }
  });

  it("A to B does not reuse A's saved-players flag while B's list is pending", async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(texts(r.toJSON())).toContain('POTCHART');
    const prevUser = mockAuth.user;
    try {
      mockGetSaved.mockReturnValue(new Promise(() => {})); // B's saved pool never answers
      mockAuth.user = { ...prevUser, uid: 'u2' };
      await act(async () => {
        r.update(<AccountScreen />);
      });
      const t = texts(r.toJSON());
      expect(t).toContain('Loading your table…');
      expect(t).not.toContain('POTCHART');
    } finally {
      mockAuth.user = prevUser;
    }
  });

  it('an account switch closes the gate until the new account is ready', async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(texts(r.toJSON())).toContain('POTCHART');
    const prevUser = mockAuth.user;
    try {
      mockAuth.user = { ...prevUser, uid: 'u2' };
      mockGame.loading = true;
      await act(async () => {
        r.update(<AccountScreen />);
      });
      expect(texts(r.toJSON())).not.toContain('POTCHART');
    } finally {
      mockAuth.user = prevUser;
    }
  });

it('loading reserves the chart space', async () => {
    mockGame.loading = true;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('POTCHART_PLACEHOLDER');
    expect(t.indexOf('POTCHART_PLACEHOLDER')).toBeLessThan(t.indexOf('AVG TABLE'));
  });

  it('ready with completed games swaps placeholder for chart', async () => {
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t).toContain('POTCHART');
    expect(t).not.toContain('POTCHART_PLACEHOLDER');
  });

  it('the chart is not rendered while loading', async () => {
    mockGame.loading = true;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect(texts(r.toJSON())).not.toContain('POTCHART');
  });

  it('not rendered with 0 counted games', async () => {
    mockGame.games = [alexGame('e1', 1, 'EUR')];
    const r = await render();
    expect(texts(r.toJSON())).not.toContain('POTCHART');
  });

  it('the chart gets only account-currency completed games', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('e1', 2, 'EUR'), { ...alexGame('a1', 3), status: 'active' }];
    await render();
    expect(lastChart().rows.map((x: any) => x.gameId ?? x.id)).toEqual(['g1']);
  });

  it('View game as Pro pushes /played-game with the gameId', async () => {
    mockGame.games = [alexGame('g1', 1)];
    await render();
    lastChart().onViewGame('g1');
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/played-game', params: { gameId: 'g1' } });
  });

  it("View game as free on one of Home's 10 pushes the route", async () => {
    mockAuth.isPro = false;
    mockGame.games = [alexGame('g1', 1)];
    await render();
    lastChart().onViewGame('g1');
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/played-game', params: { gameId: 'g1' } });
  });

  it('View game as free on an older game opens the paywall and does not navigate', async () => {
    mockAuth.isPro = false;
    mockGame.games = [
      ...Array.from({ length: 10 }, (_, i) => alexGame(`g${i + 1}`, i + 1)),
      alexGame('e1', 11, 'EUR'),
      alexGame('e2', 12, 'EUR'),
    ];
    await render();
    await act(async () => {
      lastChart().onViewGame('g1');
    });
    expect(mockPush).not.toHaveBeenCalled();
    const p = mockPaywallProps[mockPaywallProps.length - 1];
    expect(p.visible).toBe(true);
    expect(p.trigger).toEqual({ kind: 'history' });
  });
});

describe('full width on every screen', () => {
  const scrollStyle = (r: ReactTestRenderer): any =>
    StyleSheet.flatten(r.root.findAllByType(ScrollView)[0].props.contentContainerStyle);

  it('at 820 (iPad 10th gen) the content fills the width and children use window width - 40', async () => {
    mockWindowWidth = 820;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect('width' in scrollStyle(r)).toBe(false);
    expect('alignSelf' in scrollStyle(r)).toBe(false);
    expect(mockChartProps[mockChartProps.length - 1].width).toBe(780);
    expect(r.root.findAllByType(StatTileGrid)[0].props.width).toBe(780);
  });

  it('at 1366 the content still fills the width', async () => {
    mockWindowWidth = 1366;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect('width' in scrollStyle(r)).toBe(false);
    expect('alignSelf' in scrollStyle(r)).toBe(false);
    expect(mockChartProps[mockChartProps.length - 1].width).toBe(1326);
    expect(r.root.findAllByType(StatTileGrid)[0].props.width).toBe(1326);
  });

  it('at 411 nothing is forced and children use window width - 40', async () => {
    mockWindowWidth = 411;
    mockGame.games = [alexGame('g1', 1)];
    const r = await render();
    expect('width' in scrollStyle(r)).toBe(false);
    expect('alignSelf' in scrollStyle(r)).toBe(false);
    expect(mockChartProps[mockChartProps.length - 1].width).toBe(371);
    expect(r.root.findAllByType(StatTileGrid)[0].props.width).toBe(371);
  });
});

describe('locked-stat wiring', () => {
  const lastSheet = () => mockSheetProps[mockSheetProps.length - 1];
  const lastPaywall = () => mockPaywallProps[mockPaywallProps.length - 1];

  async function openAlexSheet() {
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    const r = await render();
    const row = r.root
      .findAllByType(Pressable)
      .find((p) => p.props.accessibilityLabel === 'Alex stats, rank 1');
    await press(row);
    expect(lastSheet().visible).toBe(true);
    return r;
  }

  it('a locked tap in the sheet closes it and opens the paywall with the trigger', async () => {
    mockAuth.isPro = false;
    mockAuth.isTrialing = false;
    await openAlexSheet();
    expect(lastPaywall().visible).toBe(false);
    await act(async () => {
      lastSheet().onLockedPress({ kind: 'stat', id: 'sheet.streaks', label: 'HOT STREAK' });
    });
    expect(lastSheet().visible).toBe(false);
    expect(lastPaywall().visible).toBe(true);
    expect(lastPaywall().trigger).toEqual({ kind: 'stat', id: 'sheet.streaks', label: 'HOT STREAK' });
  });

  it('passes isTrialing through to the sheet', async () => {
    mockAuth.isPro = true;
    mockAuth.isTrialing = true;
    await openAlexSheet();
    expect(lastSheet().isTrialing).toBe(true);
  });

  it('a locked tap on the records board opens the paywall with the trigger', async () => {
    mockAuth.isPro = false;
    mockAuth.isTrialing = false;
    mockGame.games = [alexGame('g1', 1), alexGame('g2', 2)];
    const r = await render();
    expect(lastPaywall().visible).toBe(false);
    await act(async () => {
      r.root.findAllByType(TableRecordsBoard)[0].props.onLockedPress({
        kind: 'stat',
        id: 'hotStreak',
        label: 'HOT STREAK',
      });
    });
    expect(lastPaywall().visible).toBe(true);
    expect(lastPaywall().trigger).toEqual({ kind: 'stat', id: 'hotStreak', label: 'HOT STREAK' });
  });

  it('while the tier is unknown, locked taps open no paywall', async () => {
    mockAuth.isPro = false;
    mockAuth.isTrialing = false;
    mockAuth.tierKnown = false;
    const r = await openAlexSheet();
    await act(async () => {
      lastSheet().onLockedPress({ kind: 'stat', id: 'sheet.streaks', label: 'HOT STREAK' });
    });
    expect(lastSheet().visible).toBe(true);
    await act(async () => {
      r.root.findAllByType(TableRecordsBoard)[0].props.onLockedPress({
        kind: 'stat',
        id: 'hotStreak',
        label: 'HOT STREAK',
      });
    });
    expect(lastPaywall().visible).toBe(false);
    expect(lastPaywall().trigger).toBeUndefined();
  });
});
