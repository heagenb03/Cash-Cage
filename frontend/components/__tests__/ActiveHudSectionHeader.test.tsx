/**
 * ActiveHudSectionHeader. Its a11y props used to default to the Players header's
 * "Add player" copy, so any other header that gained an action (or the Completed one)
 * would announce "Add player".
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
