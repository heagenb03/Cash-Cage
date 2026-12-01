/**
 * The shared empty-state label is centered under the icon ring and readable
 * (#8A8A8A is 5.73:1 on the #0A0A0A canvas; the old 35% white was ~3.3:1).
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import SummaryEmptyState from '../SummaryEmptyState';

it('centers the label and uses the readable muted grey', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<SummaryEmptyState label="Two line lock copy" icon="lock-closed-outline" />);
  });
  const text = r.root
    .findAll(n => n.props.children === 'Two line lock copy' && n.props.style != null)
    .pop()!;
  const style = StyleSheet.flatten(text.props.style);
  expect(style.textAlign).toBe('center');
  expect(style.color).toBe('#8A8A8A');
});
