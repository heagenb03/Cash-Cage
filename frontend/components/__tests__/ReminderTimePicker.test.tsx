import React from 'react';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import ReminderTimePicker from '@/components/ReminderTimePicker';

const fri = { weekday: 6, hour: 18, minute: 0 };
const sat = { weekday: 7, hour: 18, minute: 0 };

function render(value: any[], onChange: jest.Mock): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(<ReminderTimePicker value={value} onChange={onChange} />);
  });
  return tree;
}

// Finds the element carrying the prop (the Pressable composite), not its host child.
const byLabel = (tree: ReactTestRenderer, label: string) =>
  tree.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];

describe('ReminderTimePicker', () => {
  it('toggles days', () => {
    const onChange = jest.fn();
    const tree = render([fri], onChange);
    act(() => byLabel(tree, 'Saturday').props.onPress());
    expect(onChange).toHaveBeenLastCalledWith([fri, sat]);
    act(() => byLabel(tree, 'Friday').props.onPress());
    expect(onChange).toHaveBeenLastCalledWith([fri]);
  });

  it('stepper moves every day', () => {
    const onChange = jest.fn();
    const tree = render([fri, sat], onChange);
    act(() => byLabel(tree, 'Later hour').props.onPress());
    expect(onChange).toHaveBeenLastCalledWith([
      { ...fri, hour: 19 },
      { ...sat, hour: 19 },
    ]);
  });

  it('marks selected chips', () => {
    const tree = render([fri, sat], jest.fn());
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const selected = days.filter(
      (d) => byLabel(tree, d).props.accessibilityState?.selected === true,
    );
    expect(selected).toEqual(['Friday', 'Saturday']);
  });
});
