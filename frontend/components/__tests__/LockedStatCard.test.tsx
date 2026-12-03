import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import TestRenderer, { act, ReactTestInstance } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-svg', () => {
  const R = require('react');
  const mk = (n: string) => (p: any) => R.createElement(n, p, p.children);
  return {
    __esModule: true,
    default: mk('Svg'),
    Svg: mk('Svg'),
    Defs: mk('Defs'),
    LinearGradient: mk('LinearGradient'),
    Stop: mk('Stop'),
    Rect: mk('Rect'),
  };
});

import LockedStatCard, { GradientFill } from '@/components/LockedStatCard';
import { Text } from '@/components/Themed';

function render(el: React.ReactElement) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r.root;
}

describe('LockedStatCard', () => {
  it('with name: label and name only, no value or detail', () => {
    const root = render(
      <LockedStatCard label="HOT STREAK" name="Casey" onPress={() => {}} />,
    );
    expect(root.findAllByType(Text).map((t) => t.props.children)).toEqual([
      'HOT STREAK',
      'Casey',
    ]);
  });

  it('pressing the card calls onPress; a11y label is sentence case + Pro stat', () => {
    const onPress = jest.fn();
    const root = render(
      <LockedStatCard label="HOT STREAK" name="Casey" onPress={onPress} />,
    );
    const card = root.findAllByType(Pressable)[0];
    expect(card.props.accessibilityRole).toBe('button');
    expect(card.props.accessibilityLabel).toBe('Hot streak, Pro stat');
    expect(card.props.accessibilityHint).toBe('Double-tap to see Pro');
    act(() => card.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('pressing the name calls onPressName and not onPress', () => {
    const onPress = jest.fn();
    const onPressName = jest.fn();
    const root = render(
      <LockedStatCard
        label="HOT STREAK"
        name="Casey"
        onPressName={onPressName}
        nameAccessibilityLabel="Casey, record"
        onPress={onPress}
      />,
    );
    const pressables = root.findAllByType(Pressable);
    expect(pressables.length).toBe(2);
    const namePress = pressables[1];
    expect(namePress.props.accessibilityLabel).toBe('Casey, record');
    act(() => namePress.props.onPress());
    expect(onPressName).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('without name: only the label text', () => {
    const root = render(<LockedStatCard label="HOT STREAK" onPress={() => {}} />);
    expect(root.findAllByType(Text).map((t) => t.props.children)).toEqual([
      'HOT STREAK',
    ]);
  });

  it('label-only label is 10pt; named label is 9pt', () => {
    const flat = (n: any) => StyleSheet.flatten(n.props.style) as any;
    const bare = render(<LockedStatCard label="HOT STREAK" onPress={() => {}} />);
    expect(flat(bare.findAllByType(Text)[0]).fontSize).toBe(10);
    const named = render(
      <LockedStatCard label="HOT STREAK" name="Casey" onPress={() => {}} />,
    );
    expect(flat(named.findAllByType(Text)[0]).fontSize).toBe(9);
  });

  // Android ignores pointerEvents on a Text, so a tap on the label line never reached the card
  // button behind it (2026-12-02 emulator QA). The label must sit in a View that passes touches.
  it('the label sits in a pointerEvents="none" View so a tap on it reaches the card button', () => {
    const root = render(
      <LockedStatCard label="HOT STREAK" name="Casey" onPressName={() => {}} onPress={() => {}} />,
    );
    const wrappers = root.findAll(
      (n) =>
        n.props?.pointerEvents === 'none' &&
        (n as any).type !== Text &&
        typeof (n as any).type !== 'string' &&
        n.findAllByType(Text).some((t) => t.props.children === 'HOT STREAK'),
    );
    expect(wrappers.length).toBeGreaterThan(0);
  });

  it('name button is a sibling of the card button, not nested in it', () => {
    const root = render(
      <LockedStatCard
        label="HOT STREAK"
        name="Casey"
        onPressName={() => {}}
        nameAccessibilityLabel="Casey, record"
        onPress={() => {}}
      />,
    );
    const card = root.findAll(
      (n) => n.props.accessibilityLabel === 'Hot streak, Pro stat',
    )[0];
    expect(
      card.findAll((n) => n.props.accessibilityLabel === 'Casey, record').length,
    ).toBe(0);
    expect(
      root.findAll((n) => n.props.accessibilityLabel === 'Casey, record').length,
    ).toBeGreaterThan(0);
  });

  it('renders one lock-closed icon', () => {
    const root = render(
      <LockedStatCard label="HOT STREAK" name="Casey" onPress={() => {}} />,
    );
    const icons = root.findAll((n) => (n as any).type === 'Ionicons');
    expect(icons.length).toBe(1);
    expect(icons[0].props.name).toBe('lock-closed');
  });
});

describe('GradientFill', () => {
  const host = (root: ReactTestInstance, type: string) =>
    root.findAll((n: ReactTestInstance) => (n as any).type === type);
  const layoutView = (root: ReactTestInstance) =>
    root.findAll((n) => typeof n.props?.onLayout === 'function')[0];
  const lay = (root: ReactTestInstance, width: number, height: number) =>
    act(() => layoutView(root).props.onLayout({ nativeEvent: { layout: { width, height } } }));

  it('draws nothing before layout', () => {
    const root = render(<GradientFill />);
    expect(host(root, 'Svg')).toHaveLength(0);
  });

  it('after layout draws an Svg of the measured size with the #202020 to #1A1420 diagonal', () => {
    const root = render(<GradientFill />);
    expect(layoutView(root).props.pointerEvents).toBe('none');
    lay(root, 120, 80);
    const svg = host(root, 'Svg');
    expect(svg).toHaveLength(1);
    expect(svg[0].props.width).toBe(120);
    expect(svg[0].props.height).toBe(80);
    const grad = host(root, 'LinearGradient')[0];
    expect([grad.props.x1, grad.props.y1, grad.props.x2, grad.props.y2]).toEqual(['0', '0', '1', '1']);
    expect(host(root, 'Stop').map((s) => [s.props.offset, s.props.stopColor])).toEqual([
      ['0', '#202020'],
      ['1', '#1A1420'],
    ]);
    const rect = host(root, 'Rect')[0];
    expect(rect.props.fill).toBe(`url(#${grad.props.id})`);
    expect([rect.props.width, rect.props.height]).toEqual([120, 80]);
  });

  it('two instances use different gradient ids', () => {
    const root = render(
      <>
        <GradientFill />
        <GradientFill />
      </>,
    );
    for (const v of root.findAll((n) => typeof n.props?.onLayout === 'function')) {
      act(() => v.props.onLayout({ nativeEvent: { layout: { width: 10, height: 10 } } }));
    }
    const ids = host(root, 'LinearGradient').map((g) => g.props.id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('the card renders a GradientFill', () => {
    const root = render(<LockedStatCard label="HOT STREAK" onPress={() => {}} />);
    expect(root.findAllByType(GradientFill)).toHaveLength(1);
  });
});
