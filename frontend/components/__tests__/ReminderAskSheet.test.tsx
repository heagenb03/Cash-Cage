import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/components/AppModal', () => ({
  __esModule: true,
  default: (props: any) => {
    const R = require('react');
    return R.createElement(R.Fragment, null, props.children);
  },
}));
jest.mock('@/components/ModalButton', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ReminderTimePicker', () => ({ __esModule: true, default: () => null }));

import ReminderAskSheet from '../ReminderAskSheet';

it('describes the 2, 4 and 8 week check-in series', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <ReminderAskSheet
        visible
        suggestion={{ weekday: 5, hour: 18, minute: 0 } as any}
        onAccept={jest.fn()}
        onNotNow={jest.fn()}
      />,
    );
  });
  expect(JSON.stringify(r.toJSON())).toContain(
    "We'll also check in if it's been 2 weeks since your last game, and again at 4 and 8 weeks.",
  );
});
