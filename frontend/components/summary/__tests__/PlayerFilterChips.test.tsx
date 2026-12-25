import React from 'react';
import renderer, { act, ReactTestInstance } from 'react-test-renderer';
import { Text } from 'react-native';
import PlayerFilterChips from '@/components/summary/PlayerFilterChips';

// NO FlatList anywhere in this component — see the plan's Global Constraints.
// A 3-row FlatList under jest-expo/node never returns and hangs the whole suite.

function render(props: Partial<React.ComponentProps<typeof PlayerFilterChips>> = {}) {
  const onSelect = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <PlayerFilterChips
        names={['Ada', 'Bob', 'Cal']}
        selectedNames={[]}
        onChange={onSelect}
        {...props}
      />,
    );
  });
  return { tree, onSelect };
}

function chipFor(tree: renderer.ReactTestRenderer, name: string): ReactTestInstance {
  return tree.root.findAll(
    node => node.props?.accessibilityRole === 'button' && node.props?.accessibilityLabel?.includes(name),
  )[0];
}

function labels(tree: renderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).map(n => n.props.children).filter(c => typeof c === 'string');
}

// Text is imported from react-native, not @/components/Themed: Themed's Text
// renders a react-native Text underneath, so findAllByType finds it either way.
// If labels() comes back empty on the first run, that is why — not a component bug.
describe('rendering', () => {
  it('renders one chip per name', () => {
    const { tree } = render();
    expect(labels(tree)).toEqual(['Ada', 'Bob', 'Cal']);
  });

  it('renders nothing at all for an empty name list', () => {
    const { tree } = render({ names: [] });
    expect(tree.toJSON()).toBeNull();
  });
});

describe('selection', () => {
  it('adds an unselected chip to the selection', () => {
    const { tree, onSelect } = render();
    act(() => { chipFor(tree, 'Bob').props.onPress(); });
    expect(onSelect).toHaveBeenCalledWith(['Bob']);
  });

  it('adds to an existing selection (multi-select)', () => {
    const { tree, onSelect } = render({ selectedNames: ['Bob'] });
    act(() => { chipFor(tree, 'Cal').props.onPress(); });
    expect(onSelect).toHaveBeenCalledWith(['Bob', 'Cal']);
  });

  it('removes a selected chip when tapped again; none left = empty', () => {
    const { tree, onSelect } = render({ selectedNames: ['Bob'] });
    act(() => { chipFor(tree, 'Bob').props.onPress(); });
    expect(onSelect).toHaveBeenCalledWith([]);
  });
});

describe('accessibility', () => {
  it('reports selected state to assistive tech', () => {
    const { tree } = render({ selectedNames: ['Bob'] });
    expect(chipFor(tree, 'Bob').props.accessibilityState).toEqual({ selected: true });
    expect(chipFor(tree, 'Ada').props.accessibilityState).toEqual({ selected: false });
  });

  it('hints add / remove', () => {
    const { tree } = render({ selectedNames: ['Bob'] });
    expect(chipFor(tree, 'Bob').props.accessibilityHint).toBe('Removes this player from the filter');
    expect(chipFor(tree, 'Ada').props.accessibilityHint).toBe('Adds this player to the filter');
  });

  it('centres the row while still allowing it to scroll', () => {
    const { tree } = render();
    const sv = tree.root.findAll(n => n.props?.horizontal === true)[0];
    const style = [sv.props.contentContainerStyle].flat(5).reduce((a: any, b: any) => ({ ...a, ...b }), {});
    expect(style.flexGrow).toBe(1);
    expect(style.justifyContent).toBe('center');
  });

  it('gives each chip a name-bearing label, per WCAG Label in Name', () => {
    // accessibilityRole="button" means the accessible name must CONTAIN the
    // visible text. This repo settled that question on the balance cards.
    const { tree } = render();
    expect(chipFor(tree, 'Ada').props.accessibilityLabel).toContain('Ada');
  });
});
