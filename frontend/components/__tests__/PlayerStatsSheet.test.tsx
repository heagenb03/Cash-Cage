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
  const streakOf = (kind: 'up' | 'down', length: number) => ({ kind, length, endIndex: length - 1 });
  const textNode = (r: ReactTestRenderer, value: string) =>
    r.root.findAllByType(ThemedText).filter((n: any) => n.props.children === value)[0];

  it('the name is left-aligned', async () => {
    const r = await render(base);
    expect(StyleSheet.flatten(textNode(r, 'Alex').props.style).textAlign).not.toBe('center');
  });

  it('summary line: 2+ streak reads "Won/Lost N straight" in green/red, then the win rate', async () => {
    const up = await render({ ...base, currentStreak: streakOf('up', 3) });
    expect(texts(up.toJSON())).toEqual(expect.arrayContaining(['Won 3 straight', ' · wins 56%']));
    expect(StyleSheet.flatten(textNode(up, 'Won 3 straight').props.style).color).toBe(Colors.dark.success);
    const down = await render({ ...base, currentStreak: streakOf('down', 2) });
    expect(texts(down.toJSON())).toEqual(expect.arrayContaining(['Lost 2 straight', ' · wins 56%']));
    expect(StyleSheet.flatten(textNode(down, 'Lost 2 straight').props.style).color).toBe(Colors.dark.danger);
  });

  it('summary line: 1-game streak reads "Won/Lost last game"', async () => {
    const up = texts((await render({ ...base, currentStreak: streakOf('up', 1) })).toJSON());
    expect(up).toContain('Won last game');
    expect(up.some((t) => t.includes('straight'))).toBe(false);
    const down = texts((await render({ ...base, currentStreak: streakOf('down', 1) })).toJSON());
    expect(down).toContain('Lost last game');
    expect(down.some((t) => t.includes('straight'))).toBe(false);
  });

  it('summary line: no streak reads "Wins X%" with no dangling separator', async () => {
    const all = texts((await render({ ...base, currentStreak: null })).toJSON());
    expect(all).toContain('Wins 56%');
    expect(all.some((t) => t.startsWith(' · '))).toBe(false);
  });

  it('summary line: no streak and no win rate renders nothing', async () => {
    const all = texts((await render({ ...base, currentStreak: null, winRate: null })).toJSON());
    expect(all.some((t) => /wins|Wins|straight|last game/.test(t))).toBe(false);
  });

  it('no tiles', async () => {
    const all = texts((await render({ ...base, currentStreak: streakOf('up', 3) })).toJSON());
    ['GAMES', 'WIN RATE', 'STREAK', 'NET'].forEach((t) => expect(all).not.toContain(t));
    expect(all).not.toContain('$145');
  });

  it('PlayerNetChart renders before the summary line and receives the oldest-first rows', async () => {
    const rows = [
      row('a', 'EarlyGame', new Date(2026, 9, 1), 10),
      row('b', 'LateGame', new Date(2026, 9, 8), -5),
    ];
    const tree = await render({ ...base, games: 2, rows, currentStreak: streakOf('up', 3) });
    const chart = tree.root.findAllByType('PlayerNetChart' as any)[0];
    expect(chart.props.rows).toEqual(rows);
    const json = JSON.stringify(tree.toJSON());
    expect(json.indexOf('PlayerNetChart')).toBeGreaterThan(-1);
    expect(json.indexOf('PlayerNetChart')).toBeLessThan(json.indexOf('Won 3 straight'));
  });

  it('sections are Nights, Streaks, Averages, Game history in that order', async () => {
    const all = texts((await render(base)).toJSON());
    const idx = ['Nights', 'Streaks', 'Averages', 'Game history'].map((l) => all.indexOf(l));
    expect(idx[0]).toBeGreaterThan(-1);
    for (let i = 1; i < idx.length; i++) expect(idx[i]).toBeGreaterThan(idx[i - 1]);
  });

  it('section labels are plain', async () => {
    const r = await render(base);
    const st = StyleSheet.flatten(textNode(r, 'Nights').props.style);
    expect(st.color).toBe('rgba(255,255,255,0.8)');
    expect(st.fontWeight).toBe('600');
    expect(st.fontSize).toBe(13);
    expect(st.textTransform).toBeUndefined();
    expect(st.letterSpacing).toBeUndefined();
    const purpleLines = r.root
      .findAllByType(ThemedView)
      .filter((n: any) => StyleSheet.flatten(n.props.style)?.backgroundColor === 'rgba(176,114,187,0.2)');
    expect(purpleLines).toHaveLength(0);
  });

  it('no purple text in the sheet', async () => {
    const r = await render({ ...base, currentStreak: streakOf('up', 3) });
    r.root.findAllByType(ThemedText).forEach((n: any) => {
      const c = StyleSheet.flatten(n.props.style)?.color;
      expect(c).not.toBe(Colors.dark.purp);
      if (typeof c === 'string') expect(c.startsWith('rgba(176,114,187')).toBe(false);
    });
  });

  it('the chart gets the full content width', async () => {
    const stats: PlayerStats = { ...base, rows: [row('a', 'A', new Date(2026, 9, 1), 10)] };
    const r = await render(stats);
    expect(r.root.findAllByType('PlayerNetChart' as any)[0].props.width).toBe(400 - 48);
  });

  it('Biggest night and Worst night sit under Nights, before Streaks', async () => {
    const stats: PlayerStats = {
      ...base,
      biggestLoss: row('g2', 'Bad One', new Date(2026, 9, 2), -40),
    };
    const all = texts((await render(stats)).toJSON());
    const big = all.indexOf('Biggest night');
    const worst = all.indexOf('Worst night');
    expect(big).toBeGreaterThan(all.indexOf('Nights'));
    expect(big).toBeLessThan(all.indexOf('Streaks'));
    // Each row reads label, context line, value.
    expect(worst).toBe(big + 3);
    expect(all[big + 2]).toBe('$90');
    expect(all[worst + 2]).toBe('$-40');
    ['Biggest win', 'Biggest loss', 'Longest win', 'Longest loss', 'Avg net'].forEach((t) =>
      expect(all).not.toContain(t),
    );
  });

  it('Streaks lists Hot streak and Cold streak, not Current', async () => {
    const all = texts((await render(base)).toJSON());
    expect(all).toEqual(expect.arrayContaining(['Streaks', 'Hot streak', 'Cold streak']));
    expect(all).not.toContain('Current');
  });

  it('Averages lists Avg night and Avg buy-in', async () => {
    const all = texts((await render(base)).toJSON());
    const avg = all.indexOf('Averages');
    expect(avg).toBeGreaterThan(-1);
    expect(all.indexOf('Avg night')).toBeGreaterThan(avg);
    expect(all.indexOf('Avg buy-in')).toBeGreaterThan(avg);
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
      expect(closing).toContain('Biggest night');
      expect(closing).not.toContain('No completed games yet');

      await update(tree, { visible: true, name: 'Blair', stats: { ...base, games: 3, winRate: 1 / 3 } });
      const reopened = texts(tree.toJSON());
      expect(reopened).toContain('Blair');
      expect(reopened).not.toContain('Alex');
      expect(reopened).toContain('Wins 33%');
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
    const i = all.indexOf('Cold streak');
    expect(all[i + 1]).toBe(d(0));
  });

  it('Avg night is green when up, red when down, even grey at 0', async () => {
    expect(colorOf(await render(full), '$30')).toBe(Colors.dark.success);
    expect(colorOf(await render({ ...full, avgNet: -12 }), '$-12')).toBe(Colors.dark.danger);
    expect(colorOf(await render({ ...full, avgNet: 0 }), '$0')).toBe('rgba(255,255,255,0.6)');
  });

  it('Hot streak value is success green and Cold streak is danger red', async () => {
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
