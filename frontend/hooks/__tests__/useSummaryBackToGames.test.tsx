import React from 'react';
import { BackHandler } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockDismissAll = jest.fn();
jest.mock('@/hooks/useGuardedRouter', () => ({
  useGuardedRouter: () => ({ dismissAll: mockDismissAll }),
}));
// Focus = mounted, for this test.
jest.mock('expo-router', () => ({
  useFocusEffect: (cb: () => (() => void) | void) => {
    const R = require('react');
    R.useEffect(cb, [cb]);
  },
}));

import { useSummaryBackToGames } from '@/hooks/useSummaryBackToGames';

function Probe() {
  useSummaryBackToGames();
  return null;
}

let handler: (() => boolean) | null = null;
const removeMock = jest.fn();

beforeEach(() => {
  handler = null;
  removeMock.mockClear();
  mockDismissAll.mockClear();
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((
    type: string,
    h: () => boolean,
  ) => {
    if (type === 'hardwareBackPress') handler = h;
    return { remove: removeMock };
  }) as any);
});
afterEach(() => jest.restoreAllMocks());

describe('useSummaryBackToGames (bug-785)', () => {
  it('hardware back goes to the Games list and is consumed', () => {
    act(() => {
      TestRenderer.create(<Probe />);
    });
    expect(handler).not.toBeNull();
    let consumed = false;
    act(() => {
      consumed = handler!();
    });
    expect(consumed).toBe(true);
    expect(mockDismissAll).toHaveBeenCalledTimes(1);
  });

  it('removes the back handler when the screen goes away', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<Probe />);
    });
    act(() => r.unmount());
    expect(removeMock).toHaveBeenCalled();
  });
});
