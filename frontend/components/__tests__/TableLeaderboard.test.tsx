import React from 'react';
import { StyleSheet } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ isPro: true }) }));
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({ formatAmountCompact: (n: number) => `$${n}` }),
}));

import TableLeaderboard from '@/components/TableLeaderboard';
import { Text } from '@/components/Themed';
import type { LeaderboardRow, LeaderboardSortKey } from '@/utils/tableStats';

const DEFAULT_ROWS: LeaderboardRow[] = [
  { rank: 1, savedPlayerId: 'a', name: 'Alex', games: 1, net: 50, lastPlayed: null },
  { rank: 2, savedPlayerId: 'b', name: 'Bo', games: 4, net: -10, lastPlayed: null },
];

function render(rows: LeaderboardRow[] = DEFAULT_ROWS, sortKey?: LeaderboardSortKey) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <TableLeaderboard rows={rows} onPressPlayer={jest.fn()} sortKey={sortKey} />,
    );
  });
  return r.root;
}

const DATED_ROWS: LeaderboardRow[] = [
  { rank: 3, savedPlayerId: 'c', name: 'Cy', games: 2, net: -5, lastPlayed: new Date(2026, 10, 28) },
  { rank: 1, savedPlayerId: 'a', name: 'Alex', games: 1, net: 50, lastPlayed: new Date(2026, 0, 5) },
];
const byText = (root: any, s: string) => root.findAllByType(Text).find((t: any) => String(t.props.children) === s);

describe('TableLeaderboard', () => {
  it('games count renders under the name, not beside it', () => {
    const root = render();
    const name = byText(root, 'Alex');
    const games = byText(root, '1 game');
    expect(games).toBeDefined();
    expect(byText(root, '4 games')).toBeDefined();
    // Same column View, not the rank/name row.
    expect(games.parent).toBe(name.parent);
    expect(name.parent.findAllByType(Text)).toHaveLength(2);
    expect(StyleSheet.flatten(games.props.style).fontSize).toBe(12);
    const rank = byText(root, '1');
    expect(rank.parent).not.toBe(name.parent);
  });

  it('rank 1 has the same color as rank 2', () => {
    const root = render();
    expect(StyleSheet.flatten(byText(root, '1').props.style).color).toBe(
      StyleSheet.flatten(byText(root, '2').props.style).color,
    );
  });

  it('net uses the stat colors', () => {
    const root = render();
    expect(StyleSheet.flatten(byText(root, '+$50').props.style).color).toBe('#4CAF50');
    expect(StyleSheet.flatten(byText(root, '$-10').props.style).color).toBe('#DE6170');
  });

  it('net uses SpaceMono regular; name uses the system font', () => {
    const root = render();
    const net = StyleSheet.flatten(byText(root, '+$50').props.style);
    expect(net.fontFamily).toBe('SpaceMono');
    expect([undefined, 'normal', '400']).toContain(net.fontWeight);
    expect(StyleSheet.flatten(byText(root, 'Alex').props.style).fontFamily).toBeUndefined();
  });

  it('lastPlayed sort shows "Last played Nov 28, 2026" under the name', () => {
    const root = render(DATED_ROWS, 'lastPlayed');
    const line = byText(root, 'Last played Nov 28, 2026');
    expect(line).toBeDefined();
    expect(line.parent).toBe(byText(root, 'Cy').parent);
    expect(byText(root, 'Last played Jan 5, 2026')).toBeDefined();
    expect(byText(root, '2 games')).toBeUndefined();
  });

  it('lastPlayed sort with a null date falls back to the games count', () => {
    const root = render(DEFAULT_ROWS, 'lastPlayed');
    expect(byText(root, '1 game')).toBeDefined();
    expect(byText(root, '4 games')).toBeDefined();
  });

  it('other sorts show the games count', () => {
    (['net', 'games', 'name'] as const).forEach((k) => {
      const root = render(DATED_ROWS, k);
      expect(byText(root, '2 games')).toBeDefined();
      expect(byText(root, '1 game')).toBeDefined();
      expect(root.findAllByType(Text).some((t: any) => String(t.props.children).startsWith('Last played'))).toBe(false);
    });
  });

  it('rank label still reads the net rank', () => {
    const root = render(DATED_ROWS, 'lastPlayed');
    const { Pressable } = require('react-native');
    const labels = root.findAllByType(Pressable).map((p: any) => p.props.accessibilityLabel);
    expect(labels[0]).toBe('Cy stats, rank 3');
    expect(byText(root, '3')).toBeDefined();
  });
});
