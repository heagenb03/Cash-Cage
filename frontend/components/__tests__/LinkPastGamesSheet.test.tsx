import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

// react-native-web's Modal renders through a portal that react-test-renderer cannot see.
jest.mock('react-native-web/dist/exports/Modal', () => ({
  __esModule: true,
  default: ({ children }: any) => children,
}));
let mockWindowWidth = 400;
jest.mock('react-native-web/dist/exports/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWindowWidth, height: 800, scale: 1, fontScale: 1 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: require('react-native').View },
  runOnJS: (fn: any) => fn,
}));
jest.mock('react-native-gesture-handler', () => {
  const build = () => {
    const g: Record<string, any> = {};
    [
      'maxDuration', 'maxDistance', 'hitSlop', 'enabled',
      'onBegin', 'onEnd', 'onFinalize', 'requireExternalGestureToFail',
    ].forEach((m) => { g[m] = () => g; });
    return g;
  };
  return {
    GestureHandlerRootView: require('react-native').View,
    Gesture: { Tap: build },
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  };
});

import LinkPastGamesSheet from '@/components/LinkPastGamesSheet';
import ModalButton from '@/components/ModalButton';
import type { LinkEntry, LinkGroup } from '@/utils/linkPastGames';

const entry = (
  gameId: string,
  gameName: string,
  net: number,
  over: Partial<LinkEntry> = {},
): LinkEntry => ({
  ref: { gameId, playerId: 'p_' + gameId },
  gameName,
  date: new Date(2026, 9, 1 + Number(gameId.replace(/\D/g, '') || 0)),
  net,
  currency: undefined,
  visible: true,
  ...over,
});

const group = (key: string, displayName: string, entries: LinkEntry[]): LinkGroup => ({
  key,
  displayName,
  entries,
  gameCount: new Set(entries.map((e) => e.ref.gameId)).size,
});

const mike = group('mike', 'Mike', [
  entry('g1', 'Friday Night', 85),
  entry('g2', 'Thanksgiving Eve', -40),
  entry('g3', 'SecretHiddenGame', 777, { visible: false }),
  entry('g4', 'AnotherHiddenGame', 888, { visible: false }),
]);
const sam = group('sam', 'Sam', [entry('g5', 'Sam Game', 10)]);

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

const baseProps = {
  visible: true,
  onClose: () => {},
  targetName: 'Mike',
  accountCurrency: 'USD',
  busy: false,
  onConfirm: () => {},
};

const render = (props: Partial<React.ComponentProps<typeof LinkPastGamesSheet>> = {}) => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(
      <LinkPastGamesSheet {...baseProps} groups={[mike, sam]} {...props} />,
    );
  });
  return tree;
};

const rerender = (tree: ReactTestRenderer, props: any) =>
  act(() => {
    tree.update(<LinkPastGamesSheet {...baseProps} groups={[mike, sam]} {...props} />);
  });

// Check (the function component) also carries a testID prop; the TouchableOpacity is what we want.
const byId = (tree: ReactTestRenderer, testID: string) =>
  tree.root.findAll((n: any) => n.type === TouchableOpacity && n.props.testID === testID)[0];
const press = (tree: ReactTestRenderer, testID: string) =>
  act(() => {
    byId(tree, testID).props.onPress();
  });
const checked = (tree: ReactTestRenderer, testID: string) =>
  byId(tree, testID).props.accessibilityState.checked;
const expand = (tree: ReactTestRenderer, key: string) => press(tree, `link-group-toggle-${key}`);
const confirmBtn = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(ModalButton).find((b) => b.props.variant === 'confirm');

describe('LinkPastGamesSheet', () => {
  it('header copy is one sentence naming the target', () => {
    const all = texts(render().toJSON());
    expect(all).toContain("Link Mike's past games to their profile");
    expect(all).not.toContain('Link past games');
    expect(all).not.toContain('Pick the games Mike played.');
  });

  it('header wraps instead of truncating, including for a long name', () => {
    const longName = 'Bartholomew Featherstonehaugh-Montgomery';
    expect(longName).toHaveLength(40);
    const t = render({ targetName: longName });
    const header = t.root.findAll(
      (n: any) => n.type === Text && n.props.children === `Link ${longName}'s past games to their profile`,
    )[0];
    expect(header).toBeDefined();
    expect(header.props.numberOfLines).toBeUndefined();
  });

  it('only the first group starts ticked, and only when its key matches the target', () => {
    const t = render();
    expect(checked(t, 'link-group-check-mike')).toBe(true);
    expect(checked(t, 'link-group-check-sam')).toBe(false);
    const t2 = render({ targetName: 'Avery' });
    expect(checked(t2, 'link-group-check-mike')).toBe(false);
    expect(confirmBtn(t2)!.props.disabled).toBe(true);
  });

  it('ticking a group ticks every entry including hidden; unticking one entry makes it partial', () => {
    const t = render({ targetName: 'Avery' });
    press(t, 'link-group-check-mike');
    expect(confirmBtn(t)!.props.title).toBe('Link 4 games');
    expand(t, 'mike');
    expect(checked(t, 'link-entry-check-g1|p_g1')).toBe(true);
    expect(checked(t, 'link-hidden-check-mike')).toBe(true);
    press(t, 'link-entry-check-g1|p_g1');
    expect(checked(t, 'link-entry-check-g1|p_g1')).toBe(false);
    expect(checked(t, 'link-group-check-mike')).toBe('mixed');
    expect(confirmBtn(t)!.props.title).toBe('Link 3 games');
  });

  it('collapses hidden entries into one row and never renders their name, date or amount', () => {
    const t = render();
    expand(t, 'mike');
    const all = texts(t.toJSON());
    expect(all.filter((s) => s === '+2 older games')).toHaveLength(1);
    const json = JSON.stringify(t.toJSON());
    expect(json).not.toContain('SecretHiddenGame');
    expect(json).not.toContain('AnotherHiddenGame');
    expect(all.some((s) => s.includes('777') || s.includes('888'))).toBe(false);
    const hiddenDate = mike.entries[2].date.toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric',
    });
    expect(all.some((s) => s.includes(hiddenDate))).toBe(false);
    expect(all).toContain('Friday Night');
  });

  it('the hidden row checkbox toggles all hidden entries at once', () => {
    const t = render({ targetName: 'Avery' });
    expand(t, 'mike');
    press(t, 'link-hidden-check-mike');
    expect(confirmBtn(t)!.props.title).toBe('Link 2 games');
    expect(checked(t, 'link-group-check-mike')).toBe('mixed');
  });

  it('confirm counts distinct games, is disabled at 0 and while busy', () => {
    const dup = group('mike', 'Mike', [
      entry('g1', 'One', 5),
      { ...entry('g1', 'One', 6), ref: { gameId: 'g1', playerId: 'p_other' } },
    ]);
    const t = render({ groups: [dup], targetName: 'Mike' });
    expect(confirmBtn(t)!.props.title).toBe('Link 1 game');
    expect(confirmBtn(t)!.props.disabled).toBe(false);
    rerender(t, { groups: [dup], busy: true });
    expect(confirmBtn(t)!.props.disabled).toBe(true);
    const t0 = render({ targetName: 'Nobody' });
    expect(confirmBtn(t0)!.props.title).toBe('Link 0 games');
    expect(confirmBtn(t0)!.props.disabled).toBe(true);
  });

  it('confirm calls onConfirm with exactly the ticked refs', () => {
    const onConfirm = jest.fn();
    const t = render({ onConfirm });
    expand(t, 'mike');
    press(t, 'link-entry-check-g2|p_g2');
    press(t, 'link-group-check-sam');
    act(() => confirmBtn(t)!.props.onPress());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const refs = onConfirm.mock.calls[0][0];
    expect(refs).toHaveLength(4);
    expect(refs).toEqual(
      expect.arrayContaining([
        { gameId: 'g1', playerId: 'p_g1' },
        { gameId: 'g3', playerId: 'p_g3' },
        { gameId: 'g4', playerId: 'p_g4' },
        { gameId: 'g5', playerId: 'p_g5' },
      ]),
    );
  });

  it('formats net in the entry currency, else the account currency', () => {
    const g = group('mike', 'Mike', [
      entry('g1', 'Euro Night', 50, { currency: 'EUR' }),
      entry('g2', 'Plain Night', 50),
    ]);
    const t = render({ groups: [g] });
    expand(t, 'mike');
    const all = texts(t.toJSON());
    expect(all.some((s) => s.includes('€'))).toBe(true);
    expect(all.some((s) => s.includes('$'))).toBe(true);
    const t2 = render({ groups: [g], accountCurrency: 'GBP' });
    expand(t2, 'mike');
    expect(texts(t2.toJSON()).some((s) => s.includes('£'))).toBe(true);
  });

  it('renders an entry whose game currency is "constructor"', () => {
    const g = group('mike', 'Mike', [entry('g1', 'Corrupt Night', 20, { currency: 'constructor' })]);
    let t!: ReactTestRenderer;
    expect(() => {
      t = render({ groups: [g], accountCurrency: 'USD' });
    }).not.toThrow();
    expand(t, 'mike');
    expect(texts(t.toJSON()).some((s) => s.includes('$20.00'))).toBe(true);
  });

  it('empty groups show the empty state and no confirm button', () => {
    const t = render({ groups: [] });
    expect(texts(t.toJSON())).toContain('No unlinked past games.');
    expect(confirmBtn(t)).toBeUndefined();
  });

  it('checkboxes expose role and state; group label has name and count', () => {
    const t = render();
    const c = byId(t, 'link-group-check-mike');
    expect(c.props.accessibilityRole).toBe('checkbox');
    expect(c.props.accessibilityLabel).toContain('Mike');
    expect(c.props.accessibilityLabel).toContain('4 games');
    expect(c.props.accessibilityState).toEqual({ checked: true });
  });

  it('resets selection and expansion when the sheet opens again', () => {
    const t = render();
    press(t, 'link-group-check-sam');
    expand(t, 'mike');
    rerender(t, { visible: false });
    rerender(t, { visible: true });
    expect(checked(t, 'link-group-check-sam')).toBe(false);
    expect(checked(t, 'link-group-check-mike')).toBe(true);
    expect(byId(t, 'link-entry-check-g1|p_g1')).toBeUndefined();
  });
});

describe('wide-screen column', () => {
  afterEach(() => {
    mockWindowWidth = 400;
  });

  const sheetStyle = (t: ReactTestRenderer): any =>
    StyleSheet.flatten(
      t.root.findAll((n: any) => StyleSheet.flatten(n.props?.style)?.borderTopLeftRadius != null)[0].props.style,
    );

  it('at 1024 the sheet is a centered 640pt column', () => {
    mockWindowWidth = 1024;
    const style = sheetStyle(render());
    expect(style.width).toBe(640);
    expect(style.alignSelf).toBe('center');
  });

  it('at 400 the sheet has no width or alignSelf', () => {
    const style = sheetStyle(render());
    expect(style.width).toBeUndefined();
    expect(style.alignSelf).toBeUndefined();
  });
});
