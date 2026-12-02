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

function render() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <TableLeaderboard
        rows={[
          { rank: 1, savedPlayerId: 'a', name: 'Alex', games: 1, net: 50, lastPlayed: null },
          { rank: 2, savedPlayerId: 'b', name: 'Bo', games: 4, net: -10, lastPlayed: null },
        ]}
        onPressPlayer={jest.fn()}
      />,
    );
  });
  return r.root;
}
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
});
