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
import { SYNC_HOLD_MS, useSingleFlight } from '@/hooks/useSingleFlight';
import { resetNavLockForTests, tryAcquireNav } from '@/utils/navLock';

type Opts = { navigates?: boolean; key?: (...a: any[]) => string };

function mount(handler: (...a: any[]) => unknown, options?: Opts) {
  const ref: { fn: (...a: any[]) => void; renderer?: TestRenderer.ReactTestRenderer } = {
    fn: () => {},
  };
  function Probe({ h }: { h: (...a: any[]) => unknown }) {
    ref.fn = useSingleFlight(h, options);
    return null;
  }
  act(() => {
    ref.renderer = TestRenderer.create(<Probe h={handler} />);
  });
  return {
    ref,
    rerender: (h: (...a: any[]) => unknown) =>
      act(() => {
        ref.renderer!.update(<Probe h={h} />);
      }),
  };
}

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.useFakeTimers();
  resetNavLockForTests();
  Object.values(mockRouter).forEach((f) => f.mockReset());
});
afterEach(() => {
  jest.useRealTimers();
  resetNavLockForTests();
});

describe('useSingleFlight', () => {
  it('drops a second call while the first is pending', () => {
    const d = deferred();
    const h = jest.fn(() => d.promise);
    const { ref } = mount(h);
    ref.fn();
    ref.fn();
    expect(h).toHaveBeenCalledTimes(1);
  });

  it('releases after the handler resolves', async () => {
    const d = deferred();
    const h = jest.fn(() => d.promise);
    const { ref } = mount(h);
    ref.fn();
    d.resolve();
    await flush();
    ref.fn();
    expect(h).toHaveBeenCalledTimes(2);
  });

  it('releases after the handler rejects and does not swallow the error', () => {
    // Observable thenable: capture the callbacks the wrapper registers.
    let onRejected!: (e: unknown) => unknown;
    const thenable = {
      then: (_ok: unknown, rej: (e: unknown) => unknown) => {
        onRejected = rej;
      },
    };
    const h = jest.fn(() => thenable);
    const { ref } = mount(h);
    ref.fn();
    ref.fn();
    expect(h).toHaveBeenCalledTimes(1);
    const err = new Error('x');
    expect(() => onRejected(err)).toThrow(err);
    ref.fn();
    expect(h).toHaveBeenCalledTimes(2);
  });

  it('holds a sync handler for 500 ms', () => {
    const h = jest.fn();
    const { ref } = mount(h);
    expect(SYNC_HOLD_MS).toBe(500);
    ref.fn();
    ref.fn();
    expect(h).toHaveBeenCalledTimes(1);
    act(() => {
      jest.advanceTimersByTime(499);
    });
    ref.fn();
    expect(h).toHaveBeenCalledTimes(1);
    act(() => {
      jest.advanceTimersByTime(1);
    });
    ref.fn();
    expect(h).toHaveBeenCalledTimes(2);
  });

  it('a sync throw releases at once', () => {
    const h = jest
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('boom');
      })
      .mockImplementation(() => undefined);
    const { ref } = mount(h);
    expect(() => ref.fn()).toThrow('boom');
    expect(jest.getTimerCount()).toBe(0);
    ref.fn();
    expect(h).toHaveBeenCalledTimes(2);
  });

  it('navigates handler is dropped while nav is locked', () => {
    const h = jest.fn();
    const { ref } = mount(h, { navigates: true });
    tryAcquireNav();
    ref.fn();
    expect(h).not.toHaveBeenCalled();
  });

  it('data-only handler ignores the nav lock', () => {
    const h = jest.fn();
    const { ref } = mount(h);
    tryAcquireNav();
    ref.fn();
    expect(h).toHaveBeenCalledTimes(1);
  });

  it('passes arguments through', () => {
    const h = jest.fn();
    const { ref } = mount(h);
    ref.fn('a', 2);
    expect(h).toHaveBeenCalledWith('a', 2);
  });

  it('returns a stable function and calls the latest handler', () => {
    const h1 = jest.fn();
    const h2 = jest.fn();
    const seen: Array<(...a: any[]) => void> = [];
    let renderer!: TestRenderer.ReactTestRenderer;
    function P({ h }: { h: () => void }) {
      seen.push(useSingleFlight(h));
      return null;
    }
    act(() => {
      renderer = TestRenderer.create(<P h={h1} />);
    });
    act(() => {
      renderer.update(<P h={h2} />);
    });
    expect(seen[0]).toBe(seen[seen.length - 1]);
    seen[0]();
    expect(h1).not.toHaveBeenCalled();
    expect(h2).toHaveBeenCalledTimes(1);
  });

  it('in-flight state is per hook instance', () => {
    const d = deferred();
    const a = mount(jest.fn(() => d.promise));
    const hb = jest.fn();
    const b = mount(hb);
    a.ref.fn();
    b.ref.fn();
    expect(hb).toHaveBeenCalledTimes(1);
  });

  it('unmount clears the sync-hold timer', () => {
    const { ref } = mount(jest.fn());
    ref.fn();
    expect(jest.getTimerCount()).toBe(1);
    act(() => {
      ref.renderer!.unmount();
    });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('New Game regression: double tap creates one game', async () => {
    const createGame = jest.fn(() => new Promise<void>((r) => setTimeout(r, 0)));
    let guarded!: ReturnType<typeof useGuardedRouter>;
    let fn!: () => void;
    function P() {
      guarded = useGuardedRouter();
      fn = useSingleFlight(
        async () => {
          await createGame();
          guarded.push('/game/active' as any);
        },
        { navigates: true },
      );
      return null;
    }
    act(() => {
      TestRenderer.create(<P />);
    });
    // Both taps land while createGame is still pending (nav lock not yet held).
    fn();
    fn();
    expect(createGame).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(createGame).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
  });
});

describe('useSingleFlight cleanup', () => {
  it('releases a sync hold when the effect cleanup runs', () => {
    const handler = jest.fn();
    const { ref, } = mount(handler);
    const fn = ref.fn;
    fn();
    fn();
    expect(handler).toHaveBeenCalledTimes(1);
    // Cleanup (unmount here; Fast Refresh re-runs the same cleanup) must not
    // leave the hold set on the retained wrapper.
    act(() => {
      ref.renderer!.unmount();
    });
    fn();
    expect(handler).toHaveBeenCalledTimes(2);
  });

  describe('keyed', () => {
    const byId = (p: { id: string }) => p.id;

    it('drops a second call with the same key while pending', () => {
      const d = deferred();
      const h = jest.fn((_p: { id: string }) => d.promise);
      const { ref } = mount(h, { key: byId });
      ref.fn({ id: 'a' });
      ref.fn({ id: 'a' });
      expect(h).toHaveBeenCalledTimes(1);
    });

    it('runs a call with a different key while the first is pending', () => {
      const d = deferred();
      const h = jest.fn((_p: { id: string }) => d.promise);
      const { ref } = mount(h, { key: byId });
      ref.fn({ id: 'a' });
      ref.fn({ id: 'b' });
      expect(h).toHaveBeenCalledTimes(2);
    });

    it('releases per key when that key settles', async () => {
      const da = deferred();
      const db = deferred();
      const h = jest.fn((p: { id: string }) => (p.id === 'a' ? da.promise : db.promise));
      const { ref } = mount(h, { key: byId });
      ref.fn({ id: 'a' });
      ref.fn({ id: 'b' });
      da.resolve();
      await flush();
      ref.fn({ id: 'a' });
      ref.fn({ id: 'b' });
      expect(h).toHaveBeenCalledTimes(3);
    });

    it('holds a sync handler per key for 500 ms', () => {
      const h = jest.fn();
      const { ref } = mount(h, { key: byId });
      ref.fn({ id: 'a' });
      ref.fn({ id: 'b' });
      ref.fn({ id: 'a' });
      expect(h).toHaveBeenCalledTimes(2);
      act(() => {
        jest.advanceTimersByTime(SYNC_HOLD_MS);
      });
      ref.fn({ id: 'a' });
      expect(h).toHaveBeenCalledTimes(3);
    });

    it('a sync throw releases only its key at once', () => {
      const h = jest
        .fn()
        .mockImplementationOnce(() => {
          throw new Error('boom');
        })
        .mockImplementation(() => undefined);
      const { ref } = mount(h, { key: byId });
      expect(() => ref.fn({ id: 'a' })).toThrow('boom');
      ref.fn({ id: 'a' });
      expect(h).toHaveBeenCalledTimes(2);
    });

    it('unmount clears every key hold timer', () => {
      const { ref } = mount(jest.fn(), { key: byId });
      ref.fn({ id: 'a' });
      ref.fn({ id: 'b' });
      expect(jest.getTimerCount()).toBe(2);
      act(() => {
        ref.renderer!.unmount();
      });
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
