/**
 * Profile integration for item B table stats: host tiles come from stored games,
 * Table records + Leaderboard render below them, and tapping a name opens the sheet.
 * PlayerStatsSheet is stubbed (react-native-web's Modal renders through a DOM portal under
 * jest, so toJSON() is null); the stub records its props.
 */
import React from 'react';
import { Pressable } from 'react-native';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;
(global as any).document = { activeElement: null };

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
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
jest.mock('@/components/PaywallModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/HudSectionHeader', () => {
  const { Text } = require('react-native');
  return { __esModule: true, default: ({ label }: { label: string }) => <Text>{label}</Text> };
});
jest.mock('@/components/Button', () => ({ __esModule: true, default: () => null }));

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
let mockFocusCb: (() => (() => void) | void) | null = null;
let mockFocusCleanup: (() => void) | void = undefined;
jest.mock('expo-router', () => {
  const R = require('react');
  return {
    useRouter: () => ({ push: jest.fn() }),
    useFocusEffect: (cb: () => (() => void) | void) => {
      mockFocusCb = cb;
      R.useEffect(() => {
        mockFocusCleanup = cb();
        return () => {
          if (typeof mockFocusCleanup === 'function') mockFocusCleanup();
        };
      }, []);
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
  isPro: true,
  isTrialing: false,
  trialDaysRemaining: 0,
};
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));

const mockGame: any = { games: [], loading: false };
jest.mock('@/contexts/GameContext', () => ({ useGame: () => mockGame }));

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

beforeEach(() => {
  mockSheetProps.length = 0;
  mockGame.games = [];
  mockGame.loading = false;
  mockCurrency.currencyReady = true;
  mockCurrency.currencySettled = true;
  mockCurrency.currency = 'USD';
  mockRemote = {};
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
    expect(t.filter((s) => s === '—').length).toBeGreaterThanOrEqual(5);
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
    const idx = t.indexOf('GAMES');
    expect(t[idx + 1]).toBe('8');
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

  it('shows other-currency tracked total on a second line without a hardcoded dollar', async () => {
    mockGame.games = [alexGame('g1', 1), alexGame('e1', 2, 'EUR')];
    const r = await render();
    expect(texts(r.toJSON()).join(' ')).toMatch(/\+ .*€/);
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
    expect(t[t.indexOf('GAMES') + 1]).toBe('2');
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

  it('TRACKED shows a dash when no game is in the account currency, keeping the other-currency line', async () => {
    mockGame.games = [alexGame('e1', 1, 'EUR')];
    const r = await render();
    const t = texts(r.toJSON());
    const idx = t.indexOf('TRACKED');
    expect(t[idx + 1]).toBe('—');
    expect(t[idx + 2]).toMatch(/^\+ .*€/);
    expect(t).not.toContain('$0');
  });

  it('TRACKED shows a real zero total as zero, not a dash', async () => {
    mockGame.games = [mkGame('g1', 1, [{ pid: 'a', saved: 's1', buyin: 0, cashout: 0 }])];
    const r = await render();
    const t = texts(r.toJSON());
    expect(t[t.indexOf('TRACKED') + 1]).toMatch(/^\$0(\.00)?$/); // a real total, not a dash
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

  it('all six tile labels render', async () => {
    const r = await render();
    const t = texts(r.toJSON());
    ['GAMES', 'TRACKED', 'PLAYERS', 'BIGGEST POT', 'AVG POT', 'HOSTING SINCE'].forEach((l) =>
      expect(t).toContain(l),
    );
  });

  it('free still shows the upgrade card', async () => {
    mockAuth.isPro = false;
    mockAuth.isTrialing = false;
    const r = await render();
    expect(texts(r.toJSON())).toContain('CASH CAGE PRO');
  });

  it('trialing still shows the trial card', async () => {
    mockAuth.isPro = true;
    mockAuth.isTrialing = true;
    mockAuth.trialDaysRemaining = 3;
    const r = await render();
    expect(texts(r.toJSON())).toContain('PRO TRIAL');
  });
});
