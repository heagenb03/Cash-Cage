import React from 'react';
import { Linking } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/components/AppModal', () => ({
  __esModule: true,
  default: ({ children, footer, title }: any) => {
    const R = require('react');
    return R.createElement(R.Fragment, null, title, children, footer);
  },
}));
jest.mock('@/components/ModalButton', () => ({ __esModule: true, default: () => null }));

import ModalButton from '@/components/ModalButton';
import NotificationsBlockedModal from '@/components/settings/NotificationsBlockedModal';

describe('NotificationsBlockedModal', () => {
  it('Open Settings opens iOS Settings once and closes', () => {
    // react-native-web has no openSettings, so install one for this test.
    const open = jest.fn().mockResolvedValue(undefined);
    (Linking as any).openSettings = open;
    const onClose = jest.fn();
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<NotificationsBlockedModal visible onClose={onClose} />);
    });
    const buttons = r.root.findAllByType(ModalButton);
    expect(buttons.map((b) => b.props.title)).toEqual(['Not now', 'Open Settings']);
    act(() => buttons[1].props.onPress());
    expect(open).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => buttons[0].props.onPress());
    expect(open).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
