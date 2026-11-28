/**
 * The local HudSectionHeader in active.tsx. Its a11y props used to default to the
 * Players header's "Add player" copy, so any other header that gained an action
 * (or the Completed one) would announce "Add player". Rendered in isolation: the
 * whole screen needs a FlatList, which hangs under jest.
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
  useAnimatedScrollHandler: () => ({}),
  withTiming: (v: any) => v,
}));

// Everything below is imported by active.tsx but unused by the header.
jest.mock('@/contexts/GameContext', () => ({ useGame: () => ({}) }));
jest.mock('@/contexts/HelpContext', () => ({ useHelp: () => ({}) }));
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({}) }));
jest.mock('@/contexts/CurrencyContext', () => ({ useCurrency: () => ({}) }));
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn(), useRouter: () => ({}) }));
jest.mock('@/services/firebaseService', () => ({ incrementProfileStats: jest.fn() }));
jest.mock('@/services/gameService', () => ({ GameService: {} }));
jest.mock('@/services/settlementService', () => ({}));
jest.mock('@/services/savedPlayersService', () => ({}));
jest.mock('@/hooks/useReduceMotion', () => ({ useReduceMotion: () => true }));
jest.mock('@/hooks/useKeyboardVisible', () => ({ useKeyboardVisible: () => false }));
jest.mock('@/components/HelpSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/HelpHint', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/PlayerCardActive', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/PlayerCardCompleted', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/SavedPickerRow', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/Button', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ModalButton', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/PaywallModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/CashUnitPickerModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/TolerancePickerModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/SettlementModePicker', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/PaymentEditorModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/AppModal', () => ({
  __esModule: true,
  default: () => null,
  appModalStyles: {},
}));

import { HudSectionHeader } from '../active';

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

describe('active.tsx HudSectionHeader', () => {
  it('a header with no action announces no "Add player"', () => {
    const r = render(<HudSectionHeader label="Completed" />);
    expect(withLabel(r, 'Add player')).toHaveLength(0);
    expect(withHint(r, 'Opens the add player dialog')).toHaveLength(0);
  });

  it('an action header with no a11y props does not fall back to "Add player"', () => {
    const r = render(
      <HudSectionHeader label="Other" onAction={NOOP} actionIcon="chevron-down" />,
    );
    expect(withLabel(r, 'Add player')).toHaveLength(0);
    expect(withHint(r, 'Opens the add player dialog')).toHaveLength(0);
  });

  it('an explicit label is rendered (proves the query can find it)', () => {
    const r = render(
      <HudSectionHeader
        label="Players"
        onAction={NOOP}
        actionIcon="add-circle-outline"
        accessibilityLabel="Add player"
        accessibilityHint="Opens the add player dialog"
      />,
    );
    expect(withLabel(r, 'Add player').length).toBeGreaterThan(0);
  });
});
