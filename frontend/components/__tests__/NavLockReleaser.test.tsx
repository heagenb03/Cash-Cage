import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockUnsubscribe = jest.fn();
let mockStateListener: (() => void) | null = null;
const mockRef = {
  addListener: jest.fn((_event: string, cb: () => void) => {
    mockStateListener = cb;
    return mockUnsubscribe;
  }),
};
jest.mock('expo-router', () => ({ useNavigationContainerRef: () => mockRef }));

import NavLockReleaser from '@/components/NavLockReleaser';
import { isNavLocked, resetNavLockForTests, tryAcquireNav } from '@/utils/navLock';

beforeEach(() => {
  resetNavLockForTests();
  mockUnsubscribe.mockClear();
  mockStateListener = null;
});
afterEach(() => resetNavLockForTests());

describe('NavLockReleaser', () => {
  it('releases the lock on a navigation state change', () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<NavLockReleaser />);
    });
    expect(mockRef.addListener).toHaveBeenCalledWith('state', expect.any(Function));
    tryAcquireNav();
    expect(isNavLocked()).toBe(true);
    act(() => {
      mockStateListener!();
    });
    expect(isNavLocked()).toBe(false);
    act(() => renderer.unmount());
  });

  it('unsubscribes on unmount', () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<NavLockReleaser />);
    });
    act(() => renderer.unmount());
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  });
});
