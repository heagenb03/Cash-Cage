/**
 * SegmentedControl: the Banker/Direct look shared by the active game's Settings and Send Feedback.
 * Queried by testID: react-native-web rewrites accessibility props under jest-expo/node.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import SegmentedControl from '@/components/SegmentedControl';

const OPTIONS = [
  { value: 'bug', label: 'Bug', testID: 't-bug' },
  { value: 'feature', label: 'Feature', testID: 't-feature' },
] as const;

let tree: TestRenderer.ReactTestRenderer;
const onChange = jest.fn();

// The outermost node carrying the testID (the TouchableOpacity element, before host nodes).
const node = (id: string) => tree.root.findAll((n) => n.props.testID === id)[0];
const flat = (n: any) => StyleSheet.flatten(n.props.style) ?? {};

beforeEach(async () => {
  onChange.mockClear();
  await act(async () => {
    tree = TestRenderer.create(<SegmentedControl options={OPTIONS} value="bug" onChange={onChange} />);
  });
});

describe('SegmentedControl', () => {
  it('renders one button per option with its label and testID', () => {
    expect(node('t-bug')).toBeDefined();
    expect(node('t-feature')).toBeDefined();
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('"Bug"');
    expect(json).toContain('"Feature"');
  });

  it('marks only the selected option', () => {
    expect(node('t-bug').props.accessibilityState).toEqual({ selected: true });
    expect(node('t-feature').props.accessibilityState).toEqual({ selected: false });
    expect(flat(node('t-bug')).backgroundColor).toBe('#49264F');
    expect(flat(node('t-feature')).backgroundColor).toBeUndefined();
  });

  it('calls onChange on press, including the selected option', async () => {
    await act(async () => node('t-feature').props.onPress());
    await act(async () => node('t-bug').props.onPress());
    expect(onChange.mock.calls).toEqual([['feature'], ['bug']]);
  });

  it('has no borders', () => {
    const styled = tree.root.findAll((n: any) => typeof n.type !== 'string' && n.props.style != null);
    expect(styled.length).toBeGreaterThan(0);
    for (const n of styled) {
      const s = flat(n);
      expect(s.borderWidth ?? 0).toBe(0);
      expect(s.borderColor).toBeUndefined();
    }
  });
});
