import React from 'react';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

// react-native-web's Modal renders through a portal, which react-test-renderer
// cannot see; render its children inline instead.
jest.mock('react-native-web/dist/exports/Modal', () => ({
  __esModule: true,
  default: ({ visible, children }: any) => (visible ? children : null),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('@/components/NetOverTimeChart', () => ({
  __esModule: true,
  default: 'NetOverTimeChart',
}));
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({ formatAmount: (n: number) => '$' + n }),
}));

import PlayerStatsSheet from '@/components/PlayerStatsSheet';
import { PlayerStats, playerStats } from '@/utils/tableStats';

const row = (gameId: string, gameName: string, date: Date, net: number) => ({
  gameId,
  gameName,
  date,
  net,
  buyIn: 50,
});

const texts = (node: any, out: string[] = []): string[] => {
  if (node == null) return out;
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((c: any) => texts(c, out));
    return out;
  }
  if (node.children) node.children.forEach((c: any) => texts(c, out));
  return out;
};

const render = async (stats: PlayerStats | null): Promise<ReactTestRenderer> => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <PlayerStatsSheet visible onClose={() => {}} name="Alex" stats={stats} isPro />,
    );
  });
  return tree;
};

const base: PlayerStats = {
  savedPlayerId: 'sp_a',
  games: 9,
  net: 145,
  winRate: 0.556,
  biggestWin: row('g1', 'Big One', new Date(2026, 9, 1), 90),
  biggestLoss: null,
  avgNet: null,
  avgBuyIn: null,
  currentStreak: null,
  longestWinStreak: null,
  longestLossStreak: null,
  rows: [],
  runningNet: [],
  lastPlayed: null,
};

describe('PlayerStatsSheet', () => {
  it('shows the four summary values', async () => {
    const all = texts((await render(base)).toJSON());
    expect(all).toEqual(expect.arrayContaining(['9', '$145', '56%', '$90']));
  });

  it('history is newest first', async () => {
    const stats: PlayerStats = {
      ...base,
      rows: [
        row('a', 'EarlyGame', new Date(2026, 9, 1), 10),
        row('b', 'LateGame', new Date(2026, 9, 8), -5),
      ],
      runningNet: [10, 5],
    };
    const all = texts((await render(stats)).toJSON());
    expect(all.indexOf('LateGame')).toBeGreaterThan(-1);
    expect(all.indexOf('LateGame')).toBeLessThan(all.indexOf('EarlyGame'));
  });

  it('null stats show dashes', async () => {
    const all = texts((await render(playerStats([], 'sp_x', 'USD'))).toJSON());
    expect(all).toContain('—');
    expect(all).not.toContain('$0');
  });

  it('renders dashes when stats is null', async () => {
    expect(texts((await render(null)).toJSON())).toContain('—');
  });

  it('null stats show a dash for GAMES, never 0', async () => {
    const all = texts((await render(null)).toJSON());
    expect(all[all.indexOf('GAMES') + 1]).toBe('—');
    expect(all).not.toContain('0');
  });

  it('has no re-buys row', async () => {
    const r = await render(base);
    expect(texts(r.toJSON())).not.toContain('Avg re-buys');
  });
});
