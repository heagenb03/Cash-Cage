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
