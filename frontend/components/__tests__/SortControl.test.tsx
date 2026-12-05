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

// measure() on react-native-web host nodes goes through UIManager. Answer synchronously
// from the rects the test hands each node (via createNodeMock). A node with no rect never
// answers, like a view that has not been laid out. measureInWindow is mocked only as a
// tripwire for the Android test: the component must never read it (bug-583).
type Rect = { x: number; y: number; width: number; height: number };
jest.mock('react-native-web/dist/exports/UIManager', () => {
  const actual = jest.requireActual('react-native-web/dist/exports/UIManager').default;
  return {
    __esModule: true,
    default: {
      ...actual,
      measure: (node: any, cb: (...a: number[]) => void) => {
        const r = node?.mockPage?.();
        // (x, y) relative to the parent are deliberately junk: only page coords count.
        if (r) cb(-1, -1, r.width, r.height, r.x, r.y);
      },
      measureInWindow: (node: any, cb: (x: number, y: number, w: number, h: number) => void) => {
        const r = node?.mockWin?.();
        if (r) cb(r.x, r.y, r.width, r.height);
      },
    },
  };
});
let mockTriggerPage: Rect | null = null;
let mockTriggerWin: Rect | null = null; // tripwire only, see above
let mockModalPage: Rect | null = null;
function createNodeMock(el: any) {
  const id = el.props?.['data-testid'] ?? el.props?.testID;
  // Pressable's hover hook attaches DOM listeners to its host node, so stub them.
  const node = (page: () => Rect | null, win?: () => Rect | null) => ({
    mockPage: page,
    mockWin: win,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  if (id === 'leaderboard-sort') return node(() => mockTriggerPage, () => mockTriggerWin);
  if (id === 'leaderboard-sort-root') return node(() => mockModalPage);
  return null;
}

import SortControl, {
  estimatedCardHeight,
  LEADERBOARD_SORT_OPTIONS,
  menuPosition,
} from '@/components/SortControl';
import type { LeaderboardSortKey } from '@/utils/tableStats';
import { StyleSheet } from 'react-native';

// The repo's react-test-renderer typings omit create's options argument (createNodeMock).
const createWithNodeMock = TestRenderer.create as unknown as (
  el: React.ReactElement,
  opts: { createNodeMock: (el: any) => any },
) => TestRenderer.ReactTestRenderer;

function render(value: LeaderboardSortKey = 'net', onChange = jest.fn()) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = createWithNodeMock(<SortControl options={LEADERBOARD_SORT_OPTIONS} accessibilityLabel="Sort leaderboard" value={value} onChange={onChange} />, {
      createNodeMock,
    });
  });
  return r;
}

/** The first node with this testID that carries an onPress (the Pressable itself). */
const byTestId = (r: TestRenderer.ReactTestRenderer, id: string) =>
  r.root.findAll((n: any) => n.props.testID === id && typeof n.props.onPress === 'function')[0];

beforeEach(() => {
  mockModalProps.mockClear();
  mockTriggerPage = null;
  mockTriggerWin = null;
  mockModalPage = null;
});

/** The card's flattened style (the composite node that carries the testID). */
const cardStyle = (r: TestRenderer.ReactTestRenderer) =>
  StyleSheet.flatten(
    r.root.findAll((n: any) => n.props.testID === 'leaderboard-sort-card' && n.props.style)[0].props.style,
  );

describe('SortControl (leaderboard options)', () => {
  it('renders one menu item per option', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = createWithNodeMock(
        <SortControl
          options={[
            { key: 'a', label: 'Added' },
            { key: 'b', label: 'Name' },
          ]}
          value="a"
          onChange={jest.fn()}
        />,
        { createNodeMock },
      );
    });
    act(() => {
      byTestId(r, 'leaderboard-sort').props.onPress();
    });
    expect(byTestId(r, 'leaderboard-sort-a')).toBeDefined();
    expect(byTestId(r, 'leaderboard-sort-b')).toBeDefined();
    const ids = new Set(
      r.root
        .findAll((n: any) => typeof n.props.onPress === 'function' && /^leaderboard-sort-[ab]$/.test(n.props.testID ?? ''))
        .map((n: any) => n.props.testID),
    );
    expect(ids.size).toBe(2);
  });

  it('derives every testID from a custom testID prefix', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = createWithNodeMock(
        <SortControl
          testID="players-sort"
          options={[
            { key: 'a', label: 'Added' },
            { key: 'b', label: 'Name' },
          ]}
          value="a"
          onChange={jest.fn()}
        />,
        { createNodeMock },
      );
    });
    expect(byTestId(r, 'leaderboard-sort')).toBeUndefined();
    act(() => {
      byTestId(r, 'players-sort').props.onPress();
    });
    expect(byTestId(r, 'players-sort-a')).toBeDefined();
    expect(byTestId(r, 'players-sort-b')).toBeDefined();
    expect(r.root.findAll((n: any) => n.props.testID === 'players-sort-card').length).toBeGreaterThan(0);
    expect(r.root.findAll((n: any) => n.props.testID === 'players-sort-backdrop').length).toBeGreaterThan(0);
    expect(r.root.findAll((n: any) => /^leaderboard-sort/.test(n.props.testID ?? '')).length).toBe(0);
  });

  it('trigger accessibilityLabel reads "Sort leaderboard, by Net" and follows the value', () => {
    const r = render('net');
    expect(byTestId(r, 'leaderboard-sort').props.accessibilityLabel).toBe('Sort leaderboard, by Net');
    act(() => {
      r.update(<SortControl options={LEADERBOARD_SORT_OPTIONS} accessibilityLabel="Sort leaderboard" value="lastPlayed" onChange={jest.fn()} />);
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

  it('the Modal is transparent and covers the status and navigation bars on Android', () => {
    render();
    const last = mockModalProps.mock.calls[mockModalProps.mock.calls.length - 1][0];
    expect(last.statusBarTranslucent).toBe(true);
    expect(last.navigationBarTranslucent).toBe(true);
    expect(last.transparent).toBe(true);
  });

  it('the trigger label caps system font scaling at 1.3', () => {
    const r = render();
    const label = r.root.findAll((n: any) => n.props.maxFontSizeMultiplier !== undefined)[0];
    expect(label.props.maxFontSizeMultiplier).toBe(1.3);
  });

  it('closes an open menu when value changes from outside', () => {
    const r = render('net');
    act(() => byTestId(r, 'leaderboard-sort').props.onPress());
    expect(byTestId(r, 'leaderboard-sort-games')).toBeDefined();
    act(() => {
      r.update(<SortControl options={LEADERBOARD_SORT_OPTIONS} accessibilityLabel="Sort leaderboard" value="games" onChange={jest.fn()} />);
    });
    expect(byTestId(r, 'leaderboard-sort-games')).toBeUndefined();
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

describe('card placement in the Modal coordinate space', () => {
  it('card top is triggerPageY + triggerH + 6 - modalPageY, right is modalW - (triggerX + triggerW - modalX)', () => {
    // Origins that differ: the Modal root's page origin sits 54 above the trigger's.
    mockTriggerPage = { x: 300, y: 400, width: 60, height: 14 };
    mockModalPage = { x: 0, y: -54, width: 400, height: 900 };
    const r = render();
    act(() => byTestId(r, 'leaderboard-sort').props.onPress());
    const st = cardStyle(r);
    expect(st.top).toBe(400 + 14 + 6 + 54);
    expect(st.right).toBe(400 - (300 + 60 - 0));
    expect(st.opacity).not.toBe(0);
  });

  it('Android: follows measure() pageY when the trigger’s measureInWindow is 54 lower (status bar subtracted)', () => {
    // Pixel_9 / Android 15 facts: the trigger's measureInWindow y = pageY - status bar,
    // while the Modal root's measureInWindow is the full screen at y 0 (no subtraction).
    mockTriggerPage = { x: 300, y: 454, width: 60, height: 14 };
    mockTriggerWin = { x: 300, y: 400, width: 60, height: 14 };
    mockModalPage = { x: 0, y: 0, width: 400, height: 900 };
    const r = render();
    act(() => byTestId(r, 'leaderboard-sort').props.onPress());
    const st = cardStyle(r);
    expect(st.top).toBe(454 + 14 + 6);
    expect(st.right).toBe(40);
  });

  it('card stays invisible and untappable until the Modal root is measured too', () => {
    mockTriggerPage = { x: 300, y: 400, width: 60, height: 14 };
    const r = render();
    act(() => byTestId(r, 'leaderboard-sort').props.onPress());
    expect(cardStyle(r).opacity).toBe(0);
    const card = r.root.findAll((n: any) => n.props.testID === 'leaderboard-sort-card' && n.props.pointerEvents)[0];
    expect(card.props.pointerEvents).toBe('none');
  });

  it('ignores a zero-size measure() answer for the Modal root', () => {
    mockTriggerPage = { x: 300, y: 400, width: 60, height: 14 };
    mockModalPage = { x: 0, y: 0, width: 0, height: 0 };
    const r = render();
    act(() => byTestId(r, 'leaderboard-sort').props.onPress());
    expect(cardStyle(r).opacity).toBe(0);
  });
});

describe('menuPosition', () => {
  const trigger = { x: 300, y: 400, width: 60, height: 14 };
  const modal = { x: 0, y: -54, width: 400, height: 900 };

  it('estimated card height is 4 x 44 items + 3 dividers + 2 border', () => {
    expect(estimatedCardHeight(4)).toBe(181);
    expect(estimatedCardHeight(2)).toBe(91);
  });

  it('opens below the trigger, in modal coordinates, right-aligned', () => {
    expect(menuPosition(trigger, modal, 181)).toEqual({ top: 474, right: 40 });
  });

  it('uses the modal x origin for right alignment', () => {
    expect(menuPosition(trigger, { ...modal, x: 10, width: 380 }, 181).right).toBe(380 - (360 - 10));
  });

  it('flips above the trigger when below would run past the modal bottom', () => {
    const low = { ...trigger, y: 700 };
    // below = 700 + 20 + 54 = 774; 774 + 181 > 900 - 8, so bottom edge sits 6 above the trigger top.
    expect(menuPosition(low, modal, 181)).toEqual({ top: 700 + 54 - 6 - 181, right: 40 });
  });

  it('flips at the margin boundary in modal coordinates, not before it', () => {
    // fits exactly when y + 20 + 54 + 181 === 892, i.e. y = 637.
    expect(menuPosition({ ...trigger, y: 637 }, modal, 181).top).toBe(711);
    expect(menuPosition({ ...trigger, y: 638 }, modal, 181).top).toBe(638 + 54 - 6 - 181);
  });
});

describe('menuPosition, left-aligned', () => {
  const trigger = { x: 16, y: 400, width: 60, height: 14 };
  const modal = { x: 0, y: -54, width: 375, height: 900 };

  it('puts the card left edge on the trigger left edge, below it', () => {
    expect(menuPosition(trigger, modal, 181, 'left')).toEqual({ top: 474, left: 16 });
  });

  it('flips above the trigger like the right-aligned case', () => {
    expect(menuPosition({ ...trigger, y: 700 }, modal, 181, 'left')).toEqual({
      top: 700 + 54 - 6 - 181,
      left: 16,
    });
  });

  it('uses the modal x origin, and clamps to 8 at least and width - 180 - 8 at most', () => {
    expect(menuPosition({ ...trigger, x: 30 }, { ...modal, x: 10 }, 181, 'left').left).toBe(20);
    expect(menuPosition({ ...trigger, x: 2 }, modal, 181, 'left').left).toBe(8);
    expect(menuPosition({ ...trigger, x: 360 }, modal, 181, 'left').left).toBe(375 - 180 - 8);
  });

  it('the default is still right-aligned', () => {
    expect(menuPosition({ x: 300, y: 400, width: 60, height: 14 }, modal, 181)).toHaveProperty('right');
  });
});

describe('align="left"', () => {
  const { sortTriggerCompact } = jest.requireActual('@/components/SortControl');
  const flat = (r: TestRenderer.ReactTestRenderer, id: string) =>
    StyleSheet.flatten(r.root.findAll((n: any) => n.props.testID === id && n.props.style)[0].props.style);
  function renderLeft(align?: 'left' | 'right', space?: number | null) {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = createWithNodeMock(
        <SortControl options={LEADERBOARD_SORT_OPTIONS} accessibilityLabel="Sort leaderboard" value="lastPlayed" onChange={jest.fn()} space={space} align={align} />,
        { createNodeMock },
      );
    });
    return r;
  }
  const measureLast = (r: TestRenderer.ReactTestRenderer) => {
    const m = r.root.findAll(
      (n: any) => n.props.testID === 'leaderboard-sort-measure-text-lastPlayed' && typeof n.props.onLayout === 'function',
    )[0];
    act(() => {
      m.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 73, height: 16 } } });
    });
  };

  it('the compact trigger box is left-aligned, the default right-aligned', () => {
    const left = renderLeft('left', 61);
    measureLast(left);
    expect(flat(left, 'leaderboard-sort').justifyContent).toBe('flex-start');
    const right = renderLeft(undefined, 61);
    measureLast(right);
    expect(flat(right, 'leaderboard-sort').justifyContent).toBe('flex-end');
  });

  it('the measure layer mirrors to the left', () => {
    const left = flat(renderLeft('left'), 'leaderboard-sort-measure');
    expect(left.left).toBe(0);
    expect(left.right).toBeUndefined();
    expect(left.alignItems).toBe('flex-start');
    expect(flat(renderLeft(), 'leaderboard-sort-measure').right).toBe(0);
  });

  it('the visible label renders with the same text props as the hidden measuring copy, and a box at least as wide', () => {
    const r = renderLeft('left', 200);
    measureLast(r);
    const visible = r.root.findAll(
      (n: any) => n.props.maxFontSizeMultiplier === 1.3 && n.props.children === 'Last played' && !n.props.testID,
    )[0];
    const copy = r.root.findAll((n: any) => n.props.testID === 'leaderboard-sort-measure-text-lastPlayed')[0];
    expect(visible.props.numberOfLines).toBe(copy.props.numberOfLines);
    expect(visible.props.maxFontSizeMultiplier).toBe(copy.props.maxFontSizeMultiplier);
    expect(StyleSheet.flatten(visible.props.style).minWidth).toBe(74);
  });

  it('keeps the slot padding in the compact decision', () => {
    expect(sortTriggerCompact(95, 88)).toBe(true);
  });

  it('the unmeasured card sits on the left', () => {
    const r = renderLeft('left');
    act(() => {
      byTestId(r, 'leaderboard-sort').props.onPress();
    });
    const card = cardStyleFor(r);
    expect(card.left).toBe(0);
    expect(card.right).toBeUndefined();
  });
});

function cardStyleFor(r: TestRenderer.ReactTestRenderer) {
  return StyleSheet.flatten(
    r.root.findAll((n: any) => n.props.testID === 'leaderboard-sort-card' && n.props.style)[0].props.style,
  );
}

describe('chevron-only trigger when it would cover the label (bug-644)', () => {
  const { sortTriggerCompact } = jest.requireActual('@/components/SortControl');

  function renderSpace(value: LeaderboardSortKey, space?: number | null) {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = createWithNodeMock(
        <SortControl options={LEADERBOARD_SORT_OPTIONS} accessibilityLabel="Sort leaderboard" value={value} onChange={jest.fn()} space={space} />,
        { createNodeMock },
      );
    });
    return r;
  }
  /** Fires the hidden copy's onLayout for one sort key's label. */
  const measure = (r: TestRenderer.ReactTestRenderer, key: LeaderboardSortKey, width: number) => {
    const m = r.root.findAll(
      (n: any) =>
        n.props.testID === `leaderboard-sort-measure-text-${key}` && typeof n.props.onLayout === 'function',
    )[0];
    act(() => {
      m.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 16 } } });
    });
  };
  /** Strings rendered inside the visible trigger. */
  const triggerTexts = (r: TestRenderer.ReactTestRenderer) => {
    const out: string[] = [];
    const walk = (n: any) => {
      if (typeof n === 'string') return out.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(byTestId(r, 'leaderboard-sort'));
    return out;
  };

  it('sortTriggerCompact needs both numbers and compares the full width plus the 8pt slot pad', () => {
    expect(sortTriggerCompact(null, 88)).toBe(false);
    expect(sortTriggerCompact(61, null)).toBe(false);
    expect(sortTriggerCompact(undefined, 88)).toBe(false);
    expect(sortTriggerCompact(61, 88)).toBe(true);
    expect(sortTriggerCompact(110, 88)).toBe(false);
    expect(sortTriggerCompact(96, 88)).toBe(false);
    expect(sortTriggerCompact(95, 88)).toBe(true);
  });

  it('shows the full label when no space is known', () => {
    const r = renderSpace('lastPlayed');
    measure(r, 'lastPlayed', 73);
    expect(triggerTexts(r)).toContain('Last played');
  });

  it('drops to the chevron when the full trigger would not fit, and keeps label and menu', () => {
    const r = renderSpace('lastPlayed', 61);
    measure(r, 'lastPlayed', 73); // 73 + 15 chevron = 88 full width; 88 + 8 > 61
    expect(triggerTexts(r)).not.toContain('Last played');
    const trigger = byTestId(r, 'leaderboard-sort');
    expect(trigger.props.accessibilityLabel).toBe('Sort leaderboard, by Last played');
    expect(trigger.props.hitSlop).toEqual({ top: 16, bottom: 16, left: 8, right: 8 });
    act(() => {
      trigger.props.onPress();
    });
    for (const key of ['net', 'games', 'name', 'lastPlayed']) {
      expect(byTestId(r, `leaderboard-sort-${key}`)).toBeDefined();
    }
  });

  it('decides fit from the same ceil+1 width the label box renders at', () => {
    const r = renderSpace('lastPlayed', 97);
    measure(r, 'lastPlayed', 73.4); // raw 73.4 + 15 + 8 = 96.4 <= 97, but the box is 75 wide: 98 > 97
    expect(triggerTexts(r)).not.toContain('Last played');
  });

  const measureAll = (r: TestRenderer.ReactTestRenderer) => {
    measure(r, 'net', 25); // 25 + 15 + 8 = 48 <= 61: fits
    measure(r, 'games', 40); // 63 > 61
    measure(r, 'name', 60); // 83 > 61
    measure(r, 'lastPlayed', 73); // 96 > 61
  };

  it('a short sort name that fits brings the full form back on the same render', () => {
    const r = renderSpace('lastPlayed', 61);
    measureAll(r);
    expect(triggerTexts(r)).not.toContain('Last played');
    act(() => {
      r.update(<SortControl options={LEADERBOARD_SORT_OPTIONS} accessibilityLabel="Sort leaderboard" value="net" onChange={jest.fn()} space={61} />);
    });
    // No new onLayout: the width was already known, so the decision is immediate.
    expect(triggerTexts(r)).toContain('Net');
  });

  it('switching between two names that do not fit never shows the full form (no flash)', () => {
    const r = renderSpace('lastPlayed', 61);
    measureAll(r);
    act(() => {
      r.update(<SortControl options={LEADERBOARD_SORT_OPTIONS} accessibilityLabel="Sort leaderboard" value="name" onChange={jest.fn()} space={61} />);
    });
    expect(triggerTexts(r)).not.toContain('Name');
    expect(byTestId(r, 'leaderboard-sort').props.accessibilityLabel).toBe('Sort leaderboard, by Name');
  });

  it('the measuring copy is hidden from screen readers and touches', () => {
    const r = renderSpace('lastPlayed', 61);
    const wrap = r.root.findAll((n: any) => n.props.testID === 'leaderboard-sort-measure')[0];
    expect(wrap.props.accessibilityElementsHidden).toBe(true);
    expect(wrap.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(wrap.props.pointerEvents).toBe('none');
  });
});
