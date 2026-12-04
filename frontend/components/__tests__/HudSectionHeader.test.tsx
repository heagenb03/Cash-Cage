/**
 * HudSectionHeader's optional `right` slot: rendered only in centered mode, and no
 * slot at all when the prop is absent.
 */
import React from 'react';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  const chain: any = new Proxy(
    {},
    { get: (_t, prop) => (prop === 'enabled' || typeof prop === 'string' ? () => chain : undefined) },
  );
  return {
    Gesture: { Tap: () => chain },
    GestureDetector: ({ children }: any) => children,
    GestureHandlerRootView: View,
  };
});
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'View' },
  runOnJS: (fn: any) => fn,
  useSharedValue: (v: any) => ({ value: v }),
  useAnimatedStyle: () => ({}),
  withSpring: (v: any) => v,
  withTiming: (v: any) => v,
}));
jest.mock('@/hooks/useReduceMotion', () => ({ useReduceMotion: () => true }));

import { Text } from 'react-native';
import HudSectionHeader from '../HudSectionHeader';

function render(el: React.ReactElement): ReactTestRenderer {
  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r;
}

const hasRight = (r: ReactTestRenderer) =>
  r.root.findAll((n: any) => n.props.testID === 'right-marker').length > 0;

const marker = <Text testID="right-marker">sort</Text>;

describe('HudSectionHeader right slot', () => {
  it('renders in centered mode', () => {
    expect(hasRight(render(<HudSectionHeader label="Leaderboard" centered right={marker} />))).toBe(true);
  });

  it('does not render when the header is not centered', () => {
    expect(hasRight(render(<HudSectionHeader label="Leaderboard" right={marker} />))).toBe(false);
  });

  it('renders no slot when right is absent', () => {
    expect(hasRight(render(<HudSectionHeader label="Stats" centered />))).toBe(false);
  });
});

describe('HudSectionHeader right slot as a function of space (bug-644)', () => {
  const layoutOf = (r: ReactTestRenderer, id: string) =>
    r.root.findAll((n: any) => n.props.testID === id && typeof n.props.onLayout === 'function')[0];
  const lay = (node: any, x: number, width: number) =>
    act(() => {
      node.props.onLayout({ nativeEvent: { layout: { x, y: 0, width, height: 20 } } });
    });

  it('calls right(null) before layout, then with the room right of the label', () => {
    const right = jest.fn(() => marker);
    const r = render(<HudSectionHeader label="Leaderboard" centered right={right} />);
    expect(right).toHaveBeenLastCalledWith(null);
    expect(hasRight(r)).toBe(true);
    lay(layoutOf(r, 'hud-header'), 0, 335);
    lay(layoutOf(r, 'hud-header-label'), 81, 213);
    expect(right).toHaveBeenLastCalledWith(41);
  });
});

describe('HudSectionHeader right-slot minors', () => {
  const { StyleSheet } = require('react-native');
  const outer = (r: ReactTestRenderer) => {
    // The header's outermost host-ish View: the first node carrying the header style.
    return r.root.findAll((n: any) => {
      const f = StyleSheet.flatten(n.props.style ?? {});
      return f && f.flexDirection === 'row' && f.justifyContent === 'space-between';
    })[0];
  };
  const label = (r: ReactTestRenderer, text: string) =>
    r.root.findAll((n: any) => n.props.children === text && n.props.style)[0];

  it('only measures layout when right is a function (M1)', () => {
    const plain = render(<HudSectionHeader label="Stats" centered right={marker} />);
    expect(outer(plain).props.onLayout).toBeUndefined();
    expect(label(plain, 'Stats').props.onLayout).toBeUndefined();
    const none = render(<HudSectionHeader label="Stats" centered />);
    expect(outer(none).props.onLayout).toBeUndefined();
    const fn = render(<HudSectionHeader label="Leaderboard" centered right={() => marker} />);
    expect(typeof outer(fn).props.onLayout).toBe('function');
    expect(typeof label(fn, 'Leaderboard').props.onLayout).toBe('function');
  });

  it('caps the label at 2.4x system text only when a right control shares the line (M5)', () => {
    const withRight = render(<HudSectionHeader label="Leaderboard" centered right={() => marker} />);
    expect(label(withRight, 'Leaderboard').props.maxFontSizeMultiplier).toBe(2.4);
    const without = render(<HudSectionHeader label="Stats" centered />);
    expect(label(without, 'Stats').props.maxFontSizeMultiplier).toBeUndefined();
  });

  it('gives a right-slot header 44pt of touchable height without moving anything (M6)', () => {
    const r = render(<HudSectionHeader label="Leaderboard" centered right={() => marker} />);
    const f = StyleSheet.flatten(outer(r).props.style);
    expect(f.paddingVertical).toBe(14);
    expect(f.marginTop).toBe(-14);
    expect(f.marginBottom).toBe(2); // 16 - 14: the next block starts where it did
    expect(outer(r).props.pointerEvents).toBe('box-none');
    const plain = StyleSheet.flatten(outer(render(<HudSectionHeader label="Stats" centered />)).props.style);
    expect(plain.paddingVertical).toBeUndefined();
    expect(plain.marginBottom).toBe(16);
  });
});
