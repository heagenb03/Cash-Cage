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

jest.mock('expo-router', () => {
  const R = require('react');
  return {
    useRouter: () => ({ push: jest.fn() }),
    useFocusEffect: (cb: () => void) => {
      R.useEffect(cb, []); // runs once
    },
  };
});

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

const mockCurrency: any = { currencyReady: true, currency: 'USD' };
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => {
    const { createCurrencyFormatters } = require('@/utils/currencyFormat');
    const f = createCurrencyFormatters(mockCurrency.currency);
    return { ...f, currency: mockCurrency.currency, currencyReady: mockCurrency.currencyReady };
  },
}));

const mockGetSaved = jest.fn();
jest.mock('@/services/savedPlayersService', () => ({
  getSavedPlayers: (...a: any[]) => mockGetSaved(...a),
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
  mockCurrency.currency = 'USD';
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
});
