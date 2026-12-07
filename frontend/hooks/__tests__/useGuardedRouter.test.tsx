import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockRouter = {
  push: jest.fn(),
  navigate: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  dismissAll: jest.fn(),
};
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));

import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { isNavLocked, releaseNav, resetNavLockForTests } from '@/utils/navLock';

let nav: ReturnType<typeof useGuardedRouter>;
function Probe() {
  nav = useGuardedRouter();
  return null;
}

beforeEach(() => {
  resetNavLockForTests();
  Object.values(mockRouter).forEach((f) => f.mockReset());
  act(() => {
    TestRenderer.create(<Probe />);
  });
});
afterEach(() => resetNavLockForTests());

describe('useGuardedRouter', () => {
  it('second push while locked is dropped', () => {
    expect(nav.push('/a' as any)).toBe(true);
    expect(nav.push('/a' as any)).toBe(false);
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
  });

  it('back is guarded too', () => {
    nav.back();
    nav.back();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('withNavLock runs several raw calls under one acquire', () => {
    expect(
      nav.withNavLock((r) => {
        r.back();
        r.push('/game/active' as any);
      }),
    ).toBe(true);
    expect(nav.withNavLock(() => undefined)).toBe(false);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    nav.push('/b' as any);
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    releaseNav();
    nav.push('/b' as any);
    expect(mockRouter.push).toHaveBeenCalledTimes(2);
  });

  it('a throwing raw call releases the lock', () => {
    mockRouter.push.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(() => nav.push('/a' as any)).toThrow('boom');
    expect(isNavLocked()).toBe(false);
  });

  it('returns a stable object across renders', () => {
    let first: unknown;
    let second: unknown;
    let renderer!: TestRenderer.ReactTestRenderer;
    function P({ which }: { which: number }) {
      const n = useGuardedRouter();
      if (which === 1) first = n;
      else second = n;
      return null;
    }
    act(() => {
      renderer = TestRenderer.create(<P which={1} />);
    });
    act(() => {
      renderer.update(<P which={2} />);
    });
    expect(first).toBe(second);
  });
});
