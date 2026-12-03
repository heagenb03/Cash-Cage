import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import TestRenderer, { act, ReactTestInstance } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import UpgradeCard from '@/components/UpgradeCard';
import { Text, View } from '@/components/Themed';
import { freeUpgradeCopy } from '@/utils/upgradeCardCopy';

function render(el: React.ReactElement) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r.root;
}

const copy = freeUpgradeCopy(15);
// RNW rewrites accessibility props onto several wrapper nodes, so query the
// TouchableOpacity instances themselves (one per real button).
const buttons = (root: ReactTestInstance) =>
  root.findAllByType(TouchableOpacity);

describe('UpgradeCard', () => {
  it('renders label, headline and sub-line', () => {
    const texts = render(<UpgradeCard copy={copy} onPress={() => {}} />)
      .findAllByType(Text)
      .map((t) => t.props.children);
    expect(texts).toEqual([copy.label, copy.headline, copy.sub]);
  });

  it('no onDismiss: whole card is one button', () => {
    const onPress = jest.fn();
    const root = render(<UpgradeCard copy={copy} onPress={onPress} />);
    const b = buttons(root);
    expect(b.length).toBe(1);
    expect(b[0].props.accessibilityLabel).toBe(copy.a11yLabel);
    expect(b[0].props.accessibilityHint).toBe('Opens Cash Cage Pro plans');
    act(() => b[0].props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('onDismiss: close button is a sibling, not nested', () => {
    const root = render(
      <UpgradeCard
        copy={copy}
        onPress={() => {}}
        onDismiss={() => {}}
        dismissLabel="Dismiss trial reminder"
      />,
    );
    const b = buttons(root);
    expect(b.length).toBe(2);
    const close = b.find(
      (n: ReactTestInstance) => n.props.accessibilityLabel === 'Dismiss trial reminder',
    )!;
    expect(close).toBeDefined();
    let p: any = (close as any).parent;
    while (p) {
      expect(p.props.accessibilityRole).not.toBe('button');
      p = p.parent;
    }
  });

  it('pressing close calls onDismiss only', () => {
    const onPress = jest.fn();
    const onDismiss = jest.fn();
    const root = render(
      <UpgradeCard
        copy={copy}
        onPress={onPress}
        onDismiss={onDismiss}
        dismissLabel="Dismiss trial reminder"
      />,
    );
    const close = buttons(root).find(
      (n: ReactTestInstance) => n.props.accessibilityLabel === 'Dismiss trial reminder',
    )!;
    act(() => close.props.onPress());
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(0);
  });

  it('frame style', () => {
    const root = render(
      <UpgradeCard
        copy={copy}
        onPress={() => {}}
        style={{ marginBottom: 20 }}
        testID="card"
      />,
    );
    const outer = buttons(root)[0];
    const s = StyleSheet.flatten(outer.props.style) as any;
    expect(s).toMatchObject({
      backgroundColor: '#1A1A1A',
      borderColor: '#2A2A2A',
      borderRadius: 12,
      borderWidth: 1,
      marginBottom: 20,
    });
  });

  it('dismiss variant frame style', () => {
    const root = render(
      <UpgradeCard
        copy={copy}
        onPress={() => {}}
        onDismiss={() => {}}
        dismissLabel="Dismiss"
        style={{ marginBottom: 20 }}
        testID="card"
      />,
    );
    // The Themed View wrapper also carries testID (with only the caller's
    // style); the node that holds the frame is the one with the border.
    const s = root
      .findAllByProps({ testID: 'card' })
      .map((n) => StyleSheet.flatten(n.props.style) as any)
      .find((st) => st?.borderWidth === 1);
    expect(s).toBeDefined();
    expect(s).toMatchObject({
      backgroundColor: '#1A1A1A',
      borderColor: '#2A2A2A',
      borderRadius: 12,
      borderWidth: 1,
      marginBottom: 20,
    });
  });

  it('text column flexes only in the chevron row, never inside the dismiss button (flex there collapses its height)', () => {
    const column = (root: ReactTestInstance) => {
      let n: any = root.findAllByType(Text)[0];
      while (n && n.type !== View) n = n.parent;
      return n;
    };
    const chevron = render(<UpgradeCard copy={copy} onPress={() => {}} />);
    expect((StyleSheet.flatten(column(chevron).props.style) as any).flex).toBe(1);
    const dismiss = render(
      <UpgradeCard
        copy={copy}
        onPress={() => {}}
        onDismiss={() => {}}
        dismissLabel="Dismiss"
      />,
    );
    expect(
      (StyleSheet.flatten(column(dismiss).props.style) as any).flex,
    ).toBeUndefined();
  });
});
