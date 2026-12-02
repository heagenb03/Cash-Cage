import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

// react-native-web's Modal renders through a portal; render children inline while visible
// and record the props so the Android translucency flags can be checked.
const mockModalProps = jest.fn();
jest.mock('react-native-web/dist/exports/Modal', () => ({
  __esModule: true,
  default: (props: any) => {
    mockModalProps(props);
    return props.visible ? props.children : null;
  },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import LeaderboardSortControl, {
  ESTIMATED_CARD_HEIGHT,
  menuPosition,
} from '@/components/LeaderboardSortControl';
import type { LeaderboardSortKey } from '@/utils/tableStats';

function render(value: LeaderboardSortKey = 'net', onChange = jest.fn()) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<LeaderboardSortControl value={value} onChange={onChange} />);
  });
  return r;
}

/** The first node with this testID that carries an onPress (the Pressable itself). */
const byTestId = (r: TestRenderer.ReactTestRenderer, id: string) =>
  r.root.findAll((n: any) => n.props.testID === id && typeof n.props.onPress === 'function')[0];

beforeEach(() => mockModalProps.mockClear());

describe('LeaderboardSortControl', () => {
  it('trigger accessibilityLabel reads "Sort leaderboard, by Net" and follows the value', () => {
    const r = render('net');
    expect(byTestId(r, 'leaderboard-sort').props.accessibilityLabel).toBe('Sort leaderboard, by Net');
    act(() => {
      r.update(<LeaderboardSortControl value="lastPlayed" onChange={jest.fn()} />);
    });
    expect(byTestId(r, 'leaderboard-sort').props.accessibilityLabel).toBe(
      'Sort leaderboard, by Last played',
    );
  });

  it('trigger hitSlop gives a 44pt target (14 top and bottom around 12pt text)', () => {
    const r = render();
    const { hitSlop } = byTestId(r, 'leaderboard-sort').props;
    expect(hitSlop.top).toBe(14);
    expect(hitSlop.bottom).toBe(14);
  });

  it('the Modal is status- and navigation-bar translucent so its origin matches measureInWindow', () => {
    render();
    const last = mockModalProps.mock.calls[mockModalProps.mock.calls.length - 1][0];
    expect(last.statusBarTranslucent).toBe(true);
    expect(last.navigationBarTranslucent).toBe(true);
    expect(last.transparent).toBe(true);
  });

  it('opening shows the four items; a pick calls onChange and closes', () => {
    const onChange = jest.fn();
    const r = render('net', onChange);
    act(() => byTestId(r, 'leaderboard-sort').props.onPress());
    ['net', 'games', 'name', 'lastPlayed'].forEach((k) =>
      expect(byTestId(r, `leaderboard-sort-${k}`)).toBeDefined(),
    );
    act(() => byTestId(r, 'leaderboard-sort-games').props.onPress());
    expect(onChange).toHaveBeenCalledWith('games');
    expect(byTestId(r, 'leaderboard-sort-games')).toBeUndefined();
  });
});

describe('menuPosition', () => {
  const rect = { x: 300, y: 400, width: 60, height: 14 };

  it('estimated card height is 4 x 44 items + 3 dividers + 2 border', () => {
    expect(ESTIMATED_CARD_HEIGHT).toBe(181);
  });

  it('opens below the trigger, right-aligned, when it fits', () => {
    expect(menuPosition(rect, 181, 400, 900)).toEqual({ top: 420, right: 40 });
  });

  it('flips above the trigger when below would run past the window bottom', () => {
    const low = { ...rect, y: 800 };
    // below = 820; 820 + 181 > 900 - 8, so the card's bottom sits 6 above the trigger's top.
    expect(menuPosition(low, 181, 400, 900)).toEqual({ top: 800 - 6 - 181, right: 40 });
  });

  it('flips at the margin boundary, not before it', () => {
    // below = y + 20; fits exactly when y + 20 + 181 === 892.
    expect(menuPosition({ ...rect, y: 691 }, 181, 400, 900).top).toBe(711);
    expect(menuPosition({ ...rect, y: 692 }, 181, 400, 900).top).toBe(692 - 6 - 181);
  });
});
