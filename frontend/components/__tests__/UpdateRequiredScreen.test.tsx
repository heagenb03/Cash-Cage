import React from 'react';
import { Linking, StyleSheet } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

import UpdateRequiredScreen from '@/components/UpdateRequiredScreen';
import { updateStoreLink } from '@/utils/updateStoreLink';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

function render(): TestRenderer.ReactTestRenderer {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<UpdateRequiredScreen />);
  });
  return r;
}

function storeButton(r: TestRenderer.ReactTestRenderer) {
  const { label } = updateStoreLink();
  return r.root.findAll((n: any) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];
}

it('shows the platform label and opens the platform store URL', () => {
  const spy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const { url } = updateStoreLink();
  const button = storeButton(render());
  expect(button).toBeDefined();
  act(() => {
    button.props.onPress();
  });
  expect(spy).toHaveBeenCalledWith(url);
  spy.mockRestore();
});

// bug-801: alignSelf 'stretch' with maxWidth 420 left the capped button at the start edge on iPad widths.
it('centers the capped button instead of stretching it', () => {
  const style = StyleSheet.flatten(storeButton(render()).props.style({ pressed: false }));
  expect(style.alignSelf).toBe('center');
  expect(style.width).toBe('100%');
  expect(style.maxWidth).toBe(420);
});
