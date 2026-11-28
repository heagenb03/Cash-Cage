import React from 'react';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

// react-native-web's Modal renders through a portal, which react-test-renderer
// cannot see; render its children inline instead.
jest.mock('react-native-web/dist/exports/Modal', () => ({
  __esModule: true,
  // Always render children: the real Modal keeps them mounted while it slides out.
  default: ({ children }: any) => children,
}));
// Pin the window width: the jest default made the chart-width assertion pass with or without the card inset.
jest.mock('react-native-web/dist/exports/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 400, height: 800, scale: 1, fontScale: 1 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('@/components/PlayerNetChart', () => ({
  __esModule: true,
  default: 'PlayerNetChart',
  CARD_INSET: 15,
}));
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  return { GestureHandlerRootView: View };
});
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({ formatAmount: (n: number) => '$' + n }),
}));

import PlayerStatsSheet from '@/components/PlayerStatsSheet';
import { StyleSheet } from 'react-native';
import { CARD_INSET } from '@/components/PlayerNetChart';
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
  lastPlayed: null,
};

describe('PlayerStatsSheet', () => {
  it('tiles are GAMES, WIN RATE and STREAK; no NET tile', async () => {
    const stats: PlayerStats = { ...base, currentStreak: { kind: 'up', length: 3, endIndex: 2 } };
    const all = texts((await render(stats)).toJSON());
    expect(all).toEqual(expect.arrayContaining(['GAMES', 'WIN RATE', 'STREAK', '9', '56%', 'W3']));
    expect(all).not.toContain('NET');
    expect(all).not.toContain('$145');
  });

  it('PlayerNetChart renders before the tiles and receives the oldest-first rows', async () => {
    const rows = [
      row('a', 'EarlyGame', new Date(2026, 9, 1), 10),
      row('b', 'LateGame', new Date(2026, 9, 8), -5),
    ];
    const tree = await render({ ...base, games: 2, rows });
    const chart = tree.root.findAllByType('PlayerNetChart' as any)[0];
    expect(chart.props.rows).toEqual(rows);
    const all = texts(tree.toJSON());
    const json = JSON.stringify(tree.toJSON());
    expect(json.indexOf('PlayerNetChart')).toBeGreaterThan(-1);
    expect(json.indexOf('PlayerNetChart')).toBeLessThan(json.indexOf('GAMES'));
    expect(all).toContain('GAMES');
  });

  it('the chart gets the content width minus the card inset, and the tiles sit 8px below it', async () => {
    const stats: PlayerStats = { ...base, rows: [row('a', 'A', new Date(2026, 9, 1), 10)] };
    const r = await render(stats);
    expect(CARD_INSET).toBe(15);
    expect(r.root.findAllByType('PlayerNetChart' as any)[0].props.width).toBe(
      400 - 48 - 2 * CARD_INSET,
    );
    const grid = r.root.findAll((n: any) => {
      const st = StyleSheet.flatten(n.props.style);
      return typeof n.type !== 'string' && st?.flexWrap === 'wrap';
    })[0];
    expect(StyleSheet.flatten(grid.props.style).marginTop).toBe(8);
  });

  it('Biggest win sits under Averages next to Biggest loss', async () => {
    const stats: PlayerStats = {
      ...base,
      biggestLoss: row('g2', 'Bad One', new Date(2026, 9, 2), -40),
    };
    const all = texts((await render(stats)).toJSON());
    const avg = all.indexOf('Averages');
    const win = all.indexOf('Biggest win');
    const loss = all.indexOf('Biggest loss');
    expect(win).toBeGreaterThan(avg);
    expect(loss).toBe(win + 2);
    expect(all[win + 1]).toBe('$90');
    expect(all[loss + 1]).toBe('$-40');
    expect(all).not.toContain('BIGGEST WIN');
  });

  it('Streaks lists Longest win and Longest loss, not Current', async () => {
    const all = texts((await render(base)).toJSON());
    expect(all).toEqual(expect.arrayContaining(['Streaks', 'Longest win', 'Longest loss']));
    expect(all).not.toContain('Current');
  });

  it('history is newest first', async () => {
    const stats: PlayerStats = {
      ...base,
      rows: [
        row('a', 'EarlyGame', new Date(2026, 9, 1), 10),
        row('b', 'LateGame', new Date(2026, 9, 8), -5),
      ],
    };
    const all = texts((await render(stats)).toJSON());
    expect(all.indexOf('LateGame')).toBeGreaterThan(-1);
    expect(all.indexOf('LateGame')).toBeLessThan(all.indexOf('EarlyGame'));
  });

  it('null stats show only the name and "No completed games yet"', async () => {
    const all = texts((await render(null)).toJSON());
    expect(all).toEqual(['Alex', 'No completed games yet']);
  });

  it('0-game stats show only the name and "No completed games yet"', async () => {
    const all = texts((await render(playerStats([], 'sp_x', 'USD'))).toJSON());
    expect(all).toEqual(['Alex', 'No completed games yet']);
  });

  it('has no re-buys row', async () => {
    const r = await render(base);
    expect(texts(r.toJSON())).not.toContain('Avg re-buys');
  });

  describe('closing', () => {
    const mount = async (props: any): Promise<ReactTestRenderer> => {
      let tree!: ReactTestRenderer;
      await act(async () => {
        tree = TestRenderer.create(<PlayerStatsSheet onClose={() => {}} isPro {...props} />);
      });
      return tree;
    };
    const update = async (tree: ReactTestRenderer, props: any) => {
      await act(async () => {
        tree.update(<PlayerStatsSheet onClose={() => {}} isPro {...props} />);
      });
    };

    it('keeps the last player on screen while sliding closed, then shows a new player at once', async () => {
      const tree = await mount({ visible: true, name: 'Alex', stats: base });
      await update(tree, { visible: false, name: '', stats: null });
      const closing = texts(tree.toJSON());
      expect(closing).toContain('Alex');
      expect(closing).toContain('GAMES');
      expect(closing).not.toContain('No completed games yet');

      await update(tree, { visible: true, name: 'Blair', stats: { ...base, games: 3 } });
      const reopened = texts(tree.toJSON());
      expect(reopened).toContain('Blair');
      expect(reopened).not.toContain('Alex');
      expect(reopened).toContain('3');
    });

    it('a genuine 0-game player opened while visible still shows the empty state', async () => {
      const tree = await mount({ visible: false, name: '', stats: null });
      await update(tree, { visible: true, name: 'Casey', stats: playerStats([], 'sp_c', 'USD') });
      expect(texts(tree.toJSON())).toEqual(['Casey', 'No completed games yet']);
    });
  });
});
