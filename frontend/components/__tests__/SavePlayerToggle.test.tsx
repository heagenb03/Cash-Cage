import React from 'react';
import { TouchableOpacity } from 'react-native';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import SavePlayerToggle from '@/components/SavePlayerToggle';

const render = (checked: boolean, onToggle: () => void = () => {}): ReactTestRenderer => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(<SavePlayerToggle checked={checked} onToggle={onToggle} />);
  });
  return tree;
};

// The composite (TouchableOpacity) carries the props we passed; query it by testID.
const toggle = (tree: ReactTestRenderer) =>
  tree.root.findAll(
    (n: any) => n.type === TouchableOpacity && n.props.testID === 'save-player-toggle',
  )[0];

describe('SavePlayerToggle', () => {
  it('announces a checkbox role and label', () => {
    const node = toggle(render(true));
    expect(node.props.accessibilityRole).toBe('checkbox');
    expect(node.props.accessibilityLabel).toBe('Save player');
  });

  it('reports checked when on', () => {
    expect(toggle(render(true)).props.accessibilityState).toEqual({ checked: true });
  });

  it('reports unchecked when off', () => {
    expect(toggle(render(false)).props.accessibilityState).toEqual({ checked: false });
  });

  it('calls onToggle once per press', () => {
    const onToggle = jest.fn();
    const tree = render(false, onToggle);
    act(() => {
      toggle(tree).props.onPress();
    });
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
