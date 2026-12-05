/**
 * ActiveHudSectionHeader. Its a11y props used to default to the Players header's
 * "Add player" copy, so any other header that gained an action (or the Completed one)
 * would announce "Add player".
 */
import React from 'react';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';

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
}));
jest.mock('@/hooks/useReduceMotion', () => ({ useReduceMotion: () => true }));

import ActiveHudSectionHeader from '../ActiveHudSectionHeader';

const NOOP = () => {};

function render(el: React.ReactElement): ReactTestRenderer {
  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r;
}

// react-native-web may rewrite accessibilityLabel/Hint to aria-label / a11y
// props on host nodes, so match either spelling.
const withLabel = (r: ReactTestRenderer, label: string) =>
  r.root.findAll(
    (n: any) => n.props.accessibilityLabel === label || n.props['aria-label'] === label,
  );
const withHint = (r: ReactTestRenderer, hint: string) =>
  r.root.findAll(
    (n: any) => n.props.accessibilityHint === hint || n.props['aria-describedby'] === hint,
  );

describe('ActiveHudSectionHeader', () => {
  it('a header with no action announces no "Add player"', () => {
    const r = render(<ActiveHudSectionHeader label="Completed" />);
    expect(withLabel(r, 'Add player')).toHaveLength(0);
    expect(withHint(r, 'Opens the add player dialog')).toHaveLength(0);
  });

  it('an action header with no a11y props does not fall back to "Add player"', () => {
    const r = render(
      <ActiveHudSectionHeader label="Other" onAction={NOOP} actionIcon="chevron-down" />,
    );
    expect(withLabel(r, 'Add player')).toHaveLength(0);
    expect(withHint(r, 'Opens the add player dialog')).toHaveLength(0);
  });

  describe('left slot', () => {
    const layout = (r: ReactTestRenderer, id: string, width: number) => {
      const node = r.root.findAll(
        (n: any) => n.props.testID === id && typeof n.props.onLayout === 'function',
      )[0];
      act(() => {
        node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } });
      });
    };
    const slot = (r: ReactTestRenderer) =>
      r.root.findAll((n: any) => n.props.testID === 'active-hud-left-slot' && n.props.style)[0];

    it('renders the left slot with null space before layout', () => {
      const left = jest.fn(() => null);
      render(<ActiveHudSectionHeader label="Players" left={left} />);
      expect(left).toHaveBeenCalled();
      expect(left.mock.calls.every((c: any[]) => c[0] === null)).toBe(true);
    });

    it('anchors the slot at left 0 on the canvas, padded on the right', () => {
      const r = render(<ActiveHudSectionHeader label="Completed" left={() => null} />);
      const style = StyleSheet.flatten(slot(r).props.style);
      expect(style.left).toBe(0);
      expect(style.right).toBeUndefined();
      expect(style.paddingRight).toBe(8);
      expect(style.backgroundColor).toBe('#0A0A0A');
    });

    it('passes the measured space (no action)', () => {
      const left = jest.fn(() => null);
      const r = render(<ActiveHudSectionHeader label="Completed" left={left} />);
      layout(r, 'active-hud-header', 300);
      layout(r, 'active-hud-label', 100);
      expect(left).toHaveBeenLastCalledWith(100);
    });

    it('does not reserve room for the add slot, which is on the other side', () => {
      const left = jest.fn(() => null);
      const r = render(
        <ActiveHudSectionHeader
          label="Players"
          onAction={NOOP}
          actionIcon="add-circle-outline"
          left={left}
        />,
      );
      layout(r, 'active-hud-header', 300);
      layout(r, 'active-hud-label', 100);
      expect(left).toHaveBeenLastCalledWith(100);
    });

    it('stays null with only one width known', () => {
      const left = jest.fn(() => null);
      const r = render(<ActiveHudSectionHeader label="Players" left={left} />);
      layout(r, 'active-hud-header', 300);
      expect(left).toHaveBeenLastCalledWith(null);
    });

    it('leaves the label style unchanged', () => {
      const r = render(<ActiveHudSectionHeader label="Players" left={() => null} />);
      const label = r.root.findAll((n: any) => n.props.testID === 'active-hud-label' && n.props.style)[0];
      expect(StyleSheet.flatten(label.props.style)).toMatchObject({
        letterSpacing: 3,
        paddingHorizontal: 10,
        backgroundColor: '#0A0A0A',
      });
    });
  });

  it('an explicit label and hint are rendered (proves the queries can find them)', () => {
    const r = render(
      <ActiveHudSectionHeader
        label="Players"
        onAction={NOOP}
        actionIcon="add-circle-outline"
        accessibilityLabel="Add player"
        accessibilityHint="Opens the add player dialog"
      />,
    );
    expect(withLabel(r, 'Add player').length).toBeGreaterThan(0);
    expect(withHint(r, 'Opens the add player dialog').length).toBeGreaterThan(0);
  });
});
