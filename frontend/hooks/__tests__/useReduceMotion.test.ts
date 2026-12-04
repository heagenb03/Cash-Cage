export {};

type Reader = () => Promise<boolean>;

function load(reader: Reader) {
  jest.resetModules();
  // jest.mock('react-native') is inert here (aliased to react-native-web), so
  // spy on the freshly required AccessibilityInfo instead.
  const { AccessibilityInfo } = require('react-native');
  const read = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(reader);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }) as any);
  const mod = require('@/hooks/useReduceMotion');
  const React = require('react');
  const TestRenderer = require('react-test-renderer');
  return { mod, read, React, TestRenderer };
}

const priorActEnv = (global as any).IS_REACT_ACT_ENVIRONMENT;
afterAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = priorActEnv;
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('reduceMotionOnce', () => {
  it('shares one promise and one OS read across calls', async () => {
    const { mod, read } = load(() => Promise.resolve(true));
    const a = mod.reduceMotionOnce();
    const b = mod.reduceMotionOnce();
    expect(a).toBe(b);
    await expect(a).resolves.toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('fills the cache that useReduceMotion starts from', async () => {
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
    const { mod, React, TestRenderer } = load(() => Promise.resolve(true));
    await mod.reduceMotionOnce();
    let seen: boolean | undefined;
    function Probe() {
      seen = mod.useReduceMotion();
      return null;
    }
    TestRenderer.act(() => {
      TestRenderer.create(React.createElement(Probe));
    });
    expect(seen).toBe(true);
  });

  it('resolves false when the OS read rejects', async () => {
    const { mod } = load(() => Promise.reject(new Error('boom')));
    await expect(mod.reduceMotionOnce()).resolves.toBe(false);
  });

  it('resolves false after 500 ms when the read never settles', async () => {
    jest.useFakeTimers();
    const { mod } = load(() => new Promise<boolean>(() => {}));
    const p = mod.reduceMotionOnce();
    let done = false;
    p.then(() => {
      done = true;
    });
    await jest.advanceTimersByTimeAsync(499);
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toBe(false);
  });

  it('clears the timer when the OS answers', async () => {
    jest.useFakeTimers();
    const { mod } = load(() => Promise.resolve(true));
    await mod.reduceMotionOnce();
    expect(jest.getTimerCount()).toBe(0);
  });
});
