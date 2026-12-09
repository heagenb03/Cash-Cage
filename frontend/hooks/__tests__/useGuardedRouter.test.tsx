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
import { isNavLocked, releaseNav, resetNavLockForTests, tryAcquireNav } from '@/utils/navLock';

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

  it('withNavLockAsync with the lock held returns false and never calls fn', async () => {
    tryAcquireNav();
    const fn = jest.fn(async () => undefined);
    await expect(nav.withNavLockAsync(fn)).resolves.toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  it('withNavLockAsync holds the lock during the await and drops a guarded push', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((res) => {
      finish = res;
    });
    const p = nav.withNavLockAsync(async (r) => {
      await gate;
      r.push('/game/active' as any);
    });
    expect(isNavLocked()).toBe(true);
    expect(nav.push('/other' as any)).toBe(false);
    finish();
    await expect(p).resolves.toBe(true);
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith('/game/active');
    // Release is left to transitionEnd / the fallback, like the sync methods.
    expect(isNavLocked()).toBe(true);
  });

  it('withNavLockAsync releases and rethrows when fn rejects', async () => {
    await expect(
      nav.withNavLockAsync(async () => {
        throw new Error('nope');
      }),
    ).rejects.toThrow('nope');
    expect(isNavLocked()).toBe(false);
  });

  it('navigate, replace and dismissAll are guarded', () => {
    expect(nav.navigate('/a' as any)).toBe(true);
    expect(nav.navigate('/a' as any)).toBe(false);
    expect(mockRouter.navigate).toHaveBeenCalledTimes(1);
    releaseNav();
    expect(nav.replace('/a' as any)).toBe(true);
    expect(nav.replace('/a' as any)).toBe(false);
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    releaseNav();
    expect(nav.dismissAll()).toBe(true);
    expect(nav.dismissAll()).toBe(false);
    expect(mockRouter.dismissAll).toHaveBeenCalledTimes(1);
  });

  it('a throw inside withNavLock releases the lock and rethrows', () => {
    expect(() =>
      nav.withNavLock(() => {
        throw new Error('inner');
      }),
    ).toThrow('inner');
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

describe('withNavLockAsync with a slow createGame (2.6)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function slowWork(ms: number) {
    return nav.withNavLockAsync(
      () => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    );
  }

  it('a push during a 1.5 s await is still dropped at 1.2 s', async () => {
    void slowWork(1500);
    await act(async () => {
      jest.advanceTimersByTime(1200);
    });
    expect(nav.push('/game/active' as any)).toBe(false);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('after the await, the lock falls back 1000 ms later', async () => {
    const p = slowWork(1500);
    await act(async () => {
      jest.advanceTimersByTime(1500);
      await p;
    });
    await act(async () => {
      jest.advanceTimersByTime(900);
    });
    expect(isNavLocked()).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    expect(isNavLocked()).toBe(false);
  });

  it('work that never finishes frees the lock after 10 s', async () => {
    void nav.withNavLockAsync(() => new Promise<void>(() => {}));
    await act(async () => {
      jest.advanceTimersByTime(9999);
    });
    expect(isNavLocked()).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(isNavLocked()).toBe(false);
  });
});
