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
import { Text as ThemedText, View as ThemedView } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { formatShortDate } from '@/utils/formatUtils';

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
    // Each row reads label, context line, value.
    expect(loss).toBe(win + 3);
    expect(all[win + 2]).toBe('$90');
    expect(all[loss + 2]).toBe('$-40');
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

describe('PlayerStatsSheet stat rows', () => {
  const rows4 = [
    row('a', 'Opener', new Date(2026, 6, 18), -20),
    row('b', 'Second', new Date(2026, 6, 22), 30),
    row('c', 'Friday game with a very long name that should truncate', new Date(2026, 7, 4), 100),
    row('d', 'Last', new Date(2026, 7, 24), 10),
  ];
  const full: PlayerStats = {
    ...base,
    games: 4,
    rows: rows4,
    avgNet: 30,
    avgBuyIn: 50,
    biggestWin: rows4[2],
    biggestLoss: rows4[0],
    longestWinStreak: { kind: 'up', length: 3, endIndex: 3 },
    longestLossStreak: { kind: 'down', length: 1, endIndex: 0 },
  };
  const d = (i: number) => formatShortDate(rows4[i].date);
  const textNodes = (r: ReactTestRenderer, value: string) =>
    r.root.findAllByType(ThemedText).filter((n: any) => n.props.children === value);
  const colorOf = (r: ReactTestRenderer, value: string) =>
    StyleSheet.flatten(textNodes(r, value)[0].props.style).color;
  const contexts = (s: PlayerStats) => [
    'across 4 games',
    '$200 total',
    `${d(2)} · ${rows4[2].gameName}`,
    `${d(0)} · Opener`,
    `${d(1)} – ${d(3)}`,
    d(0),
  ];

  it('averages and streak rows show their context lines', async () => {
    const all = texts((await render(full)).toJSON());
    expect(all).toEqual(expect.arrayContaining(contexts(full)));
  });

  it('a one-game player reads "across 1 game"', async () => {
    const all = texts((await render({ ...full, games: 1 })).toJSON());
    expect(all).toContain('across 1 game');
    expect(all).not.toContain('across 1 games');
  });

  it('a length-1 streak shows one date, not a range', async () => {
    const all = texts((await render(full)).toJSON());
    expect(all).not.toContain(`${d(0)} – ${d(0)}`);
    const i = all.indexOf('Longest loss');
    expect(all[i + 1]).toBe(d(0));
  });

  it('Avg net is green when up, red when down, even grey at 0', async () => {
    expect(colorOf(await render(full), '$30')).toBe(Colors.dark.success);
    expect(colorOf(await render({ ...full, avgNet: -12 }), '$-12')).toBe(Colors.dark.danger);
    expect(colorOf(await render({ ...full, avgNet: 0 }), '$0')).toBe('rgba(255,255,255,0.6)');
  });

  it('Longest win value is success green and Longest loss is danger red', async () => {
    const r = await render(full);
    expect(colorOf(r, 'W3')).toBe(Colors.dark.success);
    expect(colorOf(r, 'L1')).toBe(Colors.dark.danger);
  });

  it('null rows show the dash with no context line and no color', async () => {
    const r = await render({ ...base, biggestWin: null });
    const all = texts(r.toJSON());
    expect(all.some((t) => t.includes(' · ') || t.includes(' – '))).toBe(false);
    expect(all.some((t) => t.startsWith('across ') || t.endsWith(' total'))).toBe(false);
    const dashes = textNodes(r, '—');
    expect(dashes.length).toBeGreaterThanOrEqual(6);
    dashes.forEach((n: any) =>
      expect(StyleSheet.flatten(n.props.style).color).toBe('rgba(255,255,255,0.92)'),
    );
  });

  it('context lines are single-line', async () => {
    const r = await render(full);
    // The 1-game streak's context is a bare date, which a history row date also matches.
    contexts(full).filter((c) => c !== d(0)).forEach((c) => {
      const nodes = textNodes(r, c);
      expect(nodes.length).toBeGreaterThan(0);
      nodes.forEach((n: any) => expect(n.props.numberOfLines).toBe(1));
    });
  });

  it('each ledger row has a hairline bottom divider', async () => {
    const r = await render({ ...full, rows: [] });
    const divided = r.root
      .findAllByType(ThemedView)
      .filter((n: any) => StyleSheet.flatten(n.props.style)?.borderBottomWidth === StyleSheet.hairlineWidth);
    expect(divided).toHaveLength(6);
  });
});
