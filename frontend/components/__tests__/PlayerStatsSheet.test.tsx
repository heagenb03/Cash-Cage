import React from 'react';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

// react-native-web's Modal renders through a portal, which react-test-renderer
// cannot see; render its children inline instead.
const mockModalProps = jest.fn();
jest.mock('react-native-web/dist/exports/Modal', () => ({
  __esModule: true,
  // Always render children: the real Modal keeps them mounted while it slides out.
  default: (props: any) => {
    mockModalProps(props);
    return props.children;
  },
}));
let mockWindowWidth = 400;
// Pin the window width: the jest default made the chart-width assertion pass with or without the card inset.
jest.mock('react-native-web/dist/exports/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWindowWidth, height: 800, scale: 1, fontScale: 1 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('@/components/PlayerNetChart', () => ({
  __esModule: true,
  default: 'PlayerNetChart',
}));
// The suite's RNGH mock has no GestureDetector, which the real header uses.
jest.mock('@/components/HudSectionHeader', () => ({
  __esModule: true,
  default: 'HudSectionHeader',
}));
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  return { GestureHandlerRootView: View };
});
jest.mock('@/components/LockedStatCard', () => ({
  __esModule: true,
  default: 'LockedStatCard',
}));
let mockLocale = 'en-US';
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({
    formatAmount: (n: number) => '$' + n,
    formatAmountCompact: (n: number) => '$' + n,
    meta: { locale: mockLocale },
  }),
}));

import PlayerStatsSheet from '@/components/PlayerStatsSheet';
import { StyleSheet } from 'react-native';
import { PlayerStats, playerStats } from '@/utils/tableStats';
import { Text as ThemedText } from '@/components/Themed';
import StatTile from '@/components/StatTile';
import ProTag from '@/components/ProTag';
import Colors from '@/constants/Colors';
import { formatShortDate } from '@/utils/formatUtils';
import { defaultGameName } from '@/utils/gameName';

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
      <PlayerStatsSheet visible onClose={() => {}} name="Alex" stats={stats} isPro isTrialing={false} />,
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

const streakOf = (kind: 'up' | 'down', length: number) => ({ kind, length, endIndex: length - 1 });

const textNode = (r: ReactTestRenderer, value: string) =>
  r.root.findAllByType(ThemedText).filter((n: any) => n.props.children === value)[0];

/** The nearest ancestor of the name Text with a bottom border (the header View). */
const headerOf = (r: ReactTestRenderer): any => {
  let n: any = (textNode(r, 'Alex') as any).parent;
  while (n && !StyleSheet.flatten(n.props.style)?.borderBottomWidth) n = n.parent;
  return n;
};

/** Texts inside the tile or card whose label Text reads `label`, in render order. */
const blockTexts = (r: ReactTestRenderer, label: string): string[] => {
  const block = (textNode(r, label) as any).parent;
  return block.findAllByType(ThemedText).map((n: any) => n.props.children as string);
};

const colorOf = (r: ReactTestRenderer, label: string, value: string) => {
  const block = (textNode(r, label) as any).parent;
  const node = block.findAllByType(ThemedText).filter((n: any) => n.props.children === value)[0];
  return StyleSheet.flatten(node.props.style).color;
};

/** The name the sheet hands the (mocked) chart, which renders it in the net's row. */
const chartTitle = (r: ReactTestRenderer) => r.root.findAllByType('PlayerNetChart' as any)[0]?.props.title;

describe('PlayerStatsSheet', () => {
  it('with no games the name is left-aligned, 22pt bold with a 2pt gap', async () => {
    const r = await render({ ...base, games: 0, rows: [] });
    const st = StyleSheet.flatten(textNode(r, 'Alex').props.style);
    expect(st.textAlign).not.toBe('center');
    expect(st.fontSize).toBe(22);
    expect(st.fontWeight).toBe('bold');
    expect(st.marginBottom).toBe(2);
  });

  // Heagen's pick 1A (2026-12-06): with games the name moves into the chart's net row,
  // so the sheet renders no name Text and no hairline header of its own.
  it('with games hands the name to the chart and drops its own header and "since" subline', async () => {
    const stats = {
      ...base,
      rows: [row('a', 'A', new Date(2026, 9, 1), 10), row('b', 'B', new Date(2026, 9, 8), -5)],
    };
    const r = await render(stats);
    expect(texts(r.toJSON()).some((t) => t.includes(' · since '))).toBe(false);
    expect(chartTitle(r)).toBe('Alex');
    expect(textNode(r, 'Alex')).toBeUndefined();
  });

  it('a player with no games still renders the name, the hairline header and the empty note', async () => {
    const r = await render({ ...base, games: 0, rows: [] });
    const header = headerOf(r);
    expect(StyleSheet.flatten(header.props.style).borderBottomWidth).toBe(StyleSheet.hairlineWidth);
    expect(texts(r.toJSON())).toContain('No completed games yet');
  });

  it('three tiles: WIN RATE 56%, STREAK W3 green, AVG NIGHT +$28 green', async () => {
    const r = await render({ ...base, currentStreak: streakOf('up', 3), avgNet: 28 });
    expect(blockTexts(r, 'WIN RATE')).toEqual(['WIN RATE', '56%']);
    expect(blockTexts(r, 'STREAK')).toEqual(['STREAK', 'W3']);
    expect(colorOf(r, 'STREAK', 'W3')).toBe(Colors.dark.statUp);
    expect(blockTexts(r, 'AVG NIGHT')).toEqual(['AVG NIGHT', '+$28']);
    expect(colorOf(r, 'AVG NIGHT', '+$28')).toBe(Colors.dark.statUp);
  });

  it('a losing streak and a losing average are red, with no plus', async () => {
    const r = await render({ ...base, currentStreak: streakOf('down', 2), avgNet: -12 });
    expect(colorOf(r, 'STREAK', 'L2')).toBe(Colors.dark.statDown);
    expect(colorOf(r, 'AVG NIGHT', '$-12')).toBe(Colors.dark.statDown);
  });

  it('break-even player: AVG NIGHT "$0" grey without "+", STREAK "—", WIN RATE "0%"', async () => {
    const r = await render({ ...base, winRate: 0, avgNet: 0, currentStreak: null });
    expect(blockTexts(r, 'WIN RATE')).toEqual(['WIN RATE', '0%']);
    expect(blockTexts(r, 'STREAK')).toEqual(['STREAK', '—']);
    expect(blockTexts(r, 'AVG NIGHT')).toEqual(['AVG NIGHT', '$0']);
    expect(colorOf(r, 'AVG NIGHT', '$0')).toBe('rgba(255,255,255,0.6)');
  });

  it('null win rate and no streak show dashes', async () => {
    const r = await render({ ...base, winRate: null, avgNet: null, currentStreak: null });
    expect(blockTexts(r, 'WIN RATE')).toEqual(['WIN RATE', '—']);
    expect(blockTexts(r, 'STREAK')).toEqual(['STREAK', '—']);
    expect(blockTexts(r, 'AVG NIGHT')).toEqual(['AVG NIGHT', '—']);
  });

  it('section headers are Nights, Streaks, Game history in that order, all centered', async () => {
    const r = await render(base);
    const headers = r.root.findAllByType('HudSectionHeader' as any);
    expect(headers.map((h: any) => h.props.label)).toEqual(['Nights', 'Streaks', 'Game history']);
    headers.forEach((h: any) => expect(h.props.centered).toBe(true));
  });

  it('Nights holds Biggest night, Worst night, Avg buy-in cards; Streaks holds Hot and Cold streak', async () => {
    const all = texts((await render(base)).toJSON());
    const idx = [
      'Nights',
      'BIGGEST NIGHT',
      'WORST NIGHT',
      'AVG BUY-IN',
      'Streaks',
      'HOT STREAK',
      'COLD STREAK',
      'Game history',
    ].map((l) => all.indexOf(l));
    // Section headers are mocked to a bare string element, so they only appear in props.
    expect(idx.filter((i) => i >= 0)).toEqual(
      idx.filter((i) => i >= 0).slice().sort((a, b) => a - b),
    );
    ['BIGGEST NIGHT', 'WORST NIGHT', 'AVG BUY-IN', 'HOT STREAK', 'COLD STREAK'].forEach((l) =>
      expect(all).toContain(l),
    );
    ['Biggest night', 'Averages', 'Avg night', 'Avg buy-in'].forEach((t) => expect(all).not.toContain(t));
  });

  it('Biggest night card: title is the game name, detail the date, value green', async () => {
    const r = await render({
      ...base,
      biggestWin: row('g1', 'Big One', new Date(2026, 9, 1), 90),
      biggestLoss: row('g2', 'Bad One', new Date(2026, 9, 2), -40),
    });
    const d = (day: number) => formatShortDate(new Date(2026, 9, day));
    expect(blockTexts(r, 'BIGGEST NIGHT')).toEqual(['BIGGEST NIGHT', 'Big One', d(1), '+$90']);
    expect(colorOf(r, 'BIGGEST NIGHT', '+$90')).toBe(Colors.dark.statUp);
    expect(blockTexts(r, 'WORST NIGHT')).toEqual(['WORST NIGHT', 'Bad One', d(2), '$-40']);
    expect(colorOf(r, 'WORST NIGHT', '$-40')).toBe(Colors.dark.statDown);
  });

  it('Avg buy-in card detail is "$X total"', async () => {
    const rows = [row('a', 'A', new Date(2026, 9, 1), 10), row('b', 'B', new Date(2026, 9, 8), -5)];
    const r = await render({ ...base, games: 2, rows, avgBuyIn: 50 });
    expect(blockTexts(r, 'AVG BUY-IN')).toEqual(['AVG BUY-IN', 'Over 2 games', '$100 total', '$50']);
  });

  it('Avg buy-in title counts the games behind the average', async () => {
    const five = Array.from({ length: 5 }, (_, i) => row(`g${i}`, `G${i}`, new Date(2026, 9, i + 1), 0));
    const r5 = await render({ ...base, games: 5, rows: five, avgBuyIn: 50 });
    expect(blockTexts(r5, 'AVG BUY-IN')[1]).toBe('Over 5 games');
    const r1 = await render({ ...base, games: 1, rows: five.slice(0, 1), avgBuyIn: 50 });
    expect(blockTexts(r1, 'AVG BUY-IN')[1]).toBe('Over 1 game');
  });

  it('streak titles show the net over the run; no streak has no title', async () => {
    const rows = [
      row('a', 'A', new Date(2026, 6, 1), -10),
      row('b', 'B', new Date(2026, 6, 2), -300),
      row('c', 'C', new Date(2026, 6, 3), 100),
      row('d', 'D', new Date(2026, 6, 4), 50),
      row('e', 'E', new Date(2026, 6, 5), 270),
    ];
    const r = await render({
      ...base,
      games: 5,
      rows,
      longestWinStreak: { kind: 'up', length: 3, endIndex: 4 },
      longestLossStreak: { kind: 'down', length: 2, endIndex: 1 },
    });
    expect(blockTexts(r, 'HOT STREAK')[1]).toBe('+$420 over the run');
    expect(blockTexts(r, 'COLD STREAK')[1]).toBe(`${'$' + -310} over the run`);
    const none = await render({ ...base, games: 5, rows });
    expect(blockTexts(none, 'HOT STREAK')).toEqual(['HOT STREAK', '—']);
    expect(blockTexts(none, 'COLD STREAK')).toEqual(['COLD STREAK', '—']);
  });

  it("a 1-game streak title is that game's net", async () => {
    const rows = [row('a', 'A', new Date(2026, 6, 1), 75)];
    const r = await render({ ...base, games: 1, rows, longestWinStreak: streakOf('up', 1) });
    expect(blockTexts(r, 'HOT STREAK')[1]).toBe('+$75 over the run');
  });

  it('sheet HOT STREAK card reads "W<n>" like the STREAK tile', async () => {
    const rows = [row('a', 'A', new Date(2026, 6, 18), 10), row('b', 'B', new Date(2026, 6, 22), 30)];
    const r = await render({
      ...base,
      games: 2,
      rows,
      currentStreak: streakOf('up', 2),
      longestWinStreak: streakOf('up', 2),
    });
    expect(blockTexts(r, 'STREAK')).toEqual(['STREAK', 'W2']);
    expect(blockTexts(r, 'HOT STREAK')).toContain('W2');
  });

  it('sheet COLD STREAK card reads "L<n>"', async () => {
    const rows = [
      row('a', 'A', new Date(2026, 6, 18), -10),
      row('b', 'B', new Date(2026, 6, 22), -30),
      row('c', 'C', new Date(2026, 6, 25), -5),
    ];
    const r = await render({ ...base, games: 3, rows, longestLossStreak: streakOf('down', 3) });
    expect(blockTexts(r, 'COLD STREAK')).toContain('L3');
  });

  it('a 1-game hot streak reads "W1" in statUp', async () => {
    const rows = [row('a', 'A', new Date(2026, 6, 18), 10)];
    const r = await render({ ...base, games: 1, rows, longestWinStreak: streakOf('up', 1) });
    expect(blockTexts(r, 'HOT STREAK')).toContain('W1');
    expect(colorOf(r, 'HOT STREAK', 'W1')).toBe(Colors.dark.statUp);
  });

  it('streak card detail is the range; a length-1 streak shows one date', async () => {
    const rows = [
      row('a', 'A', new Date(2026, 6, 18), -20),
      row('b', 'B', new Date(2026, 6, 22), 30),
      row('c', 'C', new Date(2026, 7, 4), 100),
      row('d', 'D', new Date(2026, 7, 24), 10),
    ];
    const r = await render({
      ...base,
      games: 4,
      rows,
      longestWinStreak: { kind: 'up', length: 3, endIndex: 3 },
      longestLossStreak: { kind: 'down', length: 1, endIndex: 0 },
    });
    const d = (i: number) => formatShortDate(rows[i].date);
    expect(blockTexts(r, 'HOT STREAK')).toEqual(['HOT STREAK', '+$140 over the run', `${d(1)} – ${d(3)}`, 'W3']);
    expect(colorOf(r, 'HOT STREAK', 'W3')).toBe(Colors.dark.statUp);
    expect(blockTexts(r, 'COLD STREAK')).toEqual(['COLD STREAK', '$-20 over the run', d(0), 'L1']);
    expect(colorOf(r, 'COLD STREAK', 'L1')).toBe(Colors.dark.statDown);
  });

  it('null cards show a dash with no title, no detail and no color', async () => {
    const r = await render({ ...base, biggestWin: null });
    ['BIGGEST NIGHT', 'WORST NIGHT', 'AVG BUY-IN', 'HOT STREAK', 'COLD STREAK'].forEach((l) => {
      expect(blockTexts(r, l)).toEqual([l, '—']);
      expect(colorOf(r, l, '—')).toBe('#EBEBEB');
    });
  });

  it('no "Last played" text', async () => {
    const all = texts((await render({ ...base, lastPlayed: new Date(2026, 9, 1) })).toJSON());
    expect(all.some((t) => t.includes('Last played'))).toBe(false);
  });

  it('chart renders before the tiles and receives the oldest-first rows', async () => {
    const rows = [
      row('a', 'EarlyGame', new Date(2026, 9, 1), 10),
      row('b', 'LateGame', new Date(2026, 9, 8), -5),
    ];
    const tree = await render({ ...base, games: 2, rows, currentStreak: streakOf('up', 3) });
    expect(tree.root.findAllByType('PlayerNetChart' as any)[0].props.rows).toEqual(rows);
    const json = JSON.stringify(tree.toJSON());
    expect(json.indexOf('PlayerNetChart')).toBeGreaterThan(-1);
    expect(json.indexOf('PlayerNetChart')).toBeLessThan(json.indexOf('WIN RATE'));
  });

  it('the chart gets the bordered content width', async () => {
    const stats: PlayerStats = { ...base, rows: [row('a', 'A', new Date(2026, 9, 1), 10)] };
    const r = await render(stats);
    expect(r.root.findAllByType('PlayerNetChart' as any)[0].props.width).toBe(400 - 48 - 2);
  });

  it('the three tiles plus gaps fit the bordered content box', async () => {
    const r = await render(base);
    const widths = r.root
      .findAllByType(StatTile)
      .map((t) => t.props.width as number);
    expect(widths).toHaveLength(3);
    expect(widths.reduce((a, b) => a + b, 0) + 16).toBeLessThanOrEqual(400 - 2 - 48);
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

  it('history signs positive nets with "+" and leaves zero and negatives alone', async () => {
    const stats: PlayerStats = {
      ...base,
      rows: [
        row('a', 'WinGame', new Date(2026, 9, 1), 61),
        row('b', 'EvenGame', new Date(2026, 9, 8), 0),
        row('c', 'LossGame', new Date(2026, 9, 15), -53),
      ],
    };
    const all = texts((await render(stats)).toJSON());
    // The mock formatter is '$' + n, so a negative reads "$-53".
    expect(all).toContain('+$61');
    expect(all).not.toContain('$61');
    expect(all).toContain('$0');
    expect(all).not.toContain('+$0');
    expect(all).toContain('$-53');
  });

  it("history hides a date-named game's repeated date and keeps a custom-named game's", async () => {
    // Current year: the date name carries no year, so the date is only hidden within it.
    const year = new Date().getFullYear();
    const dated = new Date(year, 2, 4, 12);
    const custom = new Date(year, 2, 11, 12);
    const stats: PlayerStats = {
      ...base,
      rows: [
        row('a', defaultGameName(dated), dated, 10),
        row('b', `${defaultGameName(dated)} (2)`, dated, 5),
        row('c', 'Friday Night', custom, -5),
      ],
    };
    const all = texts((await render(stats)).toJSON());
    expect(all).toContain(defaultGameName(dated));
    expect(all).toContain(`${defaultGameName(dated)} (2)`);
    expect(all).not.toContain(formatShortDate(dated));
    expect(all).toContain(formatShortDate(custom));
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
        tree = TestRenderer.create(<PlayerStatsSheet onClose={() => {}} isPro isTrialing={false} {...props} />);
      });
      return tree;
    };
    const update = async (tree: ReactTestRenderer, props: any) => {
      await act(async () => {
        tree.update(<PlayerStatsSheet onClose={() => {}} isPro isTrialing={false} {...props} />);
      });
    };

    it('keeps the last player on screen while sliding closed, then shows a new player at once', async () => {
      const tree = await mount({ visible: true, name: 'Alex', stats: base });
      await update(tree, { visible: false, name: '', stats: null });
      const closing = texts(tree.toJSON());
      expect(chartTitle(tree)).toBe('Alex');
      expect(closing).toContain('BIGGEST NIGHT');
      expect(closing).not.toContain('No completed games yet');

      await update(tree, { visible: true, name: 'Blair', stats: { ...base, games: 3, winRate: 1 / 3 } });
      const reopened = texts(tree.toJSON());
      expect(chartTitle(tree)).toBe('Blair');
      expect(reopened).toContain('33%');
    });

    it('a genuine 0-game player opened while visible still shows the empty state', async () => {
      const tree = await mount({ visible: false, name: '', stats: null });
      await update(tree, { visible: true, name: 'Casey', stats: playerStats([], 'sp_c', 'USD') });
      expect(texts(tree.toJSON())).toEqual(['Casey', 'No completed games yet']);
    });
  });

  it('forwards onDismiss to the Modal', async () => {
    const onDismiss = jest.fn();
    await act(async () => {
      TestRenderer.create(
        <PlayerStatsSheet visible onClose={() => {}} name="Alex" stats={base} isPro isTrialing={false} onDismiss={onDismiss} />,
      );
    });
    const last = mockModalProps.mock.calls[mockModalProps.mock.calls.length - 1][0];
    expect(last.onDismiss).toBe(onDismiss);
  });

  describe('Link past games row', () => {

    it('is absent without onLinkPastGames', async () => {
      const r = await render(base);
      expect(texts(r.toJSON())).not.toContain('Link past games');
    });

    it('renders after Game history and calls the handler on press', async () => {
      const onLink = jest.fn();
      let tree!: ReactTestRenderer;
      await act(async () => {
        tree = TestRenderer.create(
          <PlayerStatsSheet
            visible
            onClose={() => {}}
            name="Alex"
            stats={{ ...base, rows: [row('a', 'A', new Date(2026, 9, 1), 10)] }}
            isPro
            isTrialing={false}
            onLinkPastGames={onLink}
          />,
        );
      });
      const all = texts(tree.toJSON());
      expect(all.indexOf('Link past games')).toBeGreaterThan(all.indexOf('A'));
      const node = tree.root.findAll(
        (n: any) => n.props.accessibilityLabel === 'Link past games' || n.props.onPress && texts(n.children).includes('Link past games'),
      )[0];
      await act(async () => { (node.props.onPress ?? node.props.onClick)({}); });
      expect(onLink).toHaveBeenCalledTimes(1);
    });
  });
});

describe('wide-screen column', () => {
  afterEach(() => {
    mockWindowWidth = 400;
  });

  const sheetOf = (r: ReactTestRenderer): any => {
    let n: any = (r.root.findAllByType('PlayerNetChart' as any)[0] as any).parent;
    while (n && StyleSheet.flatten(n.props.style)?.borderTopLeftRadius == null) n = n.parent;
    return StyleSheet.flatten(n.props.style);
  };

  it('at 1024 the sheet is a centered 640pt column and children use the capped width', async () => {
    mockWindowWidth = 1024;
    const stats: PlayerStats = { ...base, rows: [row('a', 'A', new Date(2026, 9, 1), 10)] };
    const r = await render(stats);
    const style = sheetOf(r);
    expect(style.width).toBe(640);
    expect(style.alignSelf).toBe('center');
    expect(r.root.findAllByType('PlayerNetChart' as any)[0].props.width).toBe(640 - 48 - 2);
    const widths = r.root.findAllByType(StatTile).map((t) => t.props.width as number);
    expect(widths.reduce((a, b) => a + b, 0) + 16).toBeLessThanOrEqual(640 - 2 - 48);
  });

  it('at 411 the sheet has no width or alignSelf', async () => {
    mockWindowWidth = 411;
    const r = await render(base);
    const style = sheetOf(r);
    expect('width' in style).toBe(false);
    expect('alignSelf' in style).toBe(false);
  });
});

describe('Pro split', () => {
  const nineRows = Array.from({ length: 9 }, (_, i) =>
    row(`g${i}`, `Secret Game ${i}`, new Date(2026, 8, i + 1), 111 + i),
  );
  const proStats: PlayerStats = {
    ...base,
    games: 9,
    rows: nineRows,
    biggestWin: row('w', 'Secret Win', new Date(2026, 8, 3), 777),
    biggestLoss: null,
    avgBuyIn: 50,
    longestWinStreak: streakOf('up', 3),
    longestLossStreak: streakOf('down', 2),
  };

  const mountWith = async (props: any): Promise<ReactTestRenderer> => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <PlayerStatsSheet visible onClose={() => {}} name="Alex" stats={proStats} {...props} />,
      );
    });
    return tree;
  };
  const lockedLabels = (r: ReactTestRenderer) =>
    r.root.findAllByType('LockedStatCard' as any).map((n: any) => n.props.label);
  const lockedCard = (r: ReactTestRenderer, label: string): any =>
    r.root.findAllByType('LockedStatCard' as any).find((n: any) => n.props.label === label);
  const headers = (r: ReactTestRenderer): any[] => r.root.findAllByType('HudSectionHeader' as any);
  const chart = (r: ReactTestRenderer): any => r.root.findAllByType('PlayerNetChart' as any)[0];

  describe('free', () => {
    const free = { isPro: false, isTrialing: false };

    it('locks the chart, keeps the tiles and the three headers', async () => {
      const r = await mountWith(free);
      expect(chart(r).props.access).toBe('locked');
      expect(r.root.findAllByType(StatTile)).toHaveLength(3);
      expect(headers(r).map((h: any) => h.props.label)).toEqual(['Nights', 'Streaks', 'Game history']);
      headers(r).forEach((h: any) => {
        expect(h.props.right).toBeUndefined();
        expect(h.props.labelAccessibilityLabel).toBeUndefined();
      });
    });

    it('renders one locked row per stat and a game count, with none of the data', async () => {
      const r = await mountWith(free);
      expect(lockedLabels(r)).toEqual([
        'BIGGEST NIGHT',
        'WORST NIGHT',
        'AVG BUY-IN',
        'HOT STREAK',
        'COLD STREAK',
        '9 GAMES',
      ]);
      const all = texts(r.toJSON()).join('|');
      expect(all).not.toContain('Secret');
      expect(all).not.toContain('777');
      expect(all).not.toContain('total');
      expect(all).not.toContain(formatShortDate(new Date(2026, 8, 3)));
      expect(all).not.toContain('W3');
    });

    it('says 1 GAME for a single row', async () => {
      const r = await mountWith({ ...free, stats: { ...proStats, games: 1, rows: [nineRows[0]] } });
      expect(lockedLabels(r)).toContain('1 GAME');
    });

    it('renders the locked rows even when biggestLoss is null', async () => {
      const r = await mountWith(free);
      expect(proStats.biggestLoss).toBeNull();
      expect(lockedLabels(r)).toContain('WORST NIGHT');
    });

    it('sends a typed trigger for each locked surface', async () => {
      const onLockedPress = jest.fn();
      const r = await mountWith({ ...free, onLockedPress });
      lockedCard(r, 'HOT STREAK').props.onPress();
      expect(onLockedPress).toHaveBeenLastCalledWith({
        kind: 'stat',
        id: 'sheet.streaks',
        label: 'HOT STREAK',
      });
      lockedCard(r, '9 GAMES').props.onPress();
      expect(onLockedPress).toHaveBeenLastCalledWith({
        kind: 'stat',
        id: 'sheet.history',
        label: 'GAME HISTORY',
      });
      chart(r).props.onLockedPress();
      expect(onLockedPress).toHaveBeenLastCalledWith({
        kind: 'stat',
        id: 'sheet.chart',
        label: 'NET OVER TIME',
      });
    });

    it('does not throw when onLockedPress is absent', async () => {
      const r = await mountWith(free);
      expect(() => lockedCard(r, 'HOT STREAK').props.onPress()).not.toThrow();
    });
  });

  describe('trial', () => {
    it('tags the chart and the three headers, and shows the values', async () => {
      const r = await mountWith({ isPro: true, isTrialing: true });
      expect(chart(r).props.access).toBe('tagged');
      expect(headers(r)).toHaveLength(3);
      headers(r).forEach((h: any) => {
        expect(h.props.right.type).toBe(ProTag);
        expect(h.props.labelAccessibilityLabel).toBe(`${h.props.label}, Pro`);
      });
      expect(lockedLabels(r)).toEqual([]);
      expect(texts(r.toJSON())).toContain('Secret Game 0');
      expect(blockTexts(r, 'BIGGEST NIGHT')).toContain('+$777');
    });
  });

  describe('paid Pro', () => {
    it('opens the chart and leaves headers untagged', async () => {
      const r = await mountWith({ isPro: true, isTrialing: false });
      expect(chart(r).props.access).toBe('open');
      headers(r).forEach((h: any) => {
        expect(h.props.right).toBeUndefined();
        expect(h.props.labelAccessibilityLabel).toBeUndefined();
      });
      expect(lockedLabels(r)).toEqual([]);
    });
  });

  it('switches from tagged to locked on rerender', async () => {
    const r = await mountWith({ isPro: true, isTrialing: true });
    await act(async () => {
      r.update(
        <PlayerStatsSheet
          visible
          onClose={() => {}}
          name="Alex"
          stats={proStats}
          isPro={false}
          isTrialing={false}
        />,
      );
    });
    expect(lockedLabels(r)).toContain('HOT STREAK');
    expect(chart(r).props.access).toBe('locked');
  });

  it('a free player with no games still shows only the empty note', async () => {
    const r = await mountWith({ isPro: false, isTrialing: false, stats: { ...base, games: 0, rows: [] } });
    expect(texts(r.toJSON())).toEqual(['Alex', 'No completed games yet']);
    expect(lockedLabels(r)).toEqual([]);
  });
});
