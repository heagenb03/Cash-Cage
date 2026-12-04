import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

import { useLaunchSequence, type LaunchPhase } from '@/hooks/useLaunchSequence';

function deferred() {
  let resolve!: (v: boolean) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<boolean>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let latest: { phase: LaunchPhase; reduced: boolean | null };
function Probe(p: { ready: boolean; reader: () => Promise<boolean> }) {
  latest = useLaunchSequence({ ready: p.ready, readReduceMotion: p.reader });
  return null;
}

function mount(ready: boolean, d: ReturnType<typeof deferred>) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Probe ready={ready} reader={() => d.promise} />);
  });
  const set = (next: boolean) =>
    act(() => {
      r.update(<Probe ready={next} reader={() => d.promise} />);
    });
  return { r, set };
}

async function resolveWith(d: ReturnType<typeof deferred>, v: boolean) {
  await act(async () => {
    d.resolve(v);
    await d.promise;
  });
}
const tick = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms);
  });

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('useLaunchSequence', () => {
  it('stays pending until the reader resolves, even when ready', async () => {
    const d = deferred();
    mount(true, d);
    tick(5000);
    expect(latest.phase).toBe('pending');
    expect(latest.reduced).toBeNull();
    await resolveWith(d, false);
    expect(latest.phase).toBe('bars');
    expect(latest.reduced).toBe(false);
  });

  it('ready from the start: ending at 740 ms, done at 1740 ms', async () => {
    const d = deferred();
    mount(true, d);
    await resolveWith(d, false);
    tick(739);
    expect(latest.phase).toBe('bars');
    tick(1);
    expect(latest.phase).toBe('ending');
    tick(999);
    expect(latest.phase).toBe('ending');
    tick(1);
    expect(latest.phase).toBe('done');
  });

  it('not ready: holds past 740 ms and 5000 ms, ends at once when ready', async () => {
    const d = deferred();
    const { set } = mount(false, d);
    await resolveWith(d, false);
    tick(740);
    expect(latest.phase).toBe('hold');
    tick(5000);
    expect(latest.phase).toBe('hold');
    set(true);
    expect(latest.phase).toBe('ending');
  });

  it('ready at 300 ms still waits for 740 ms', async () => {
    const d = deferred();
    const { set } = mount(false, d);
    await resolveWith(d, false);
    tick(300);
    set(true);
    expect(latest.phase).toBe('bars');
    tick(439);
    expect(latest.phase).toBe('bars');
    tick(1);
    expect(latest.phase).toBe('ending');
  });

  it('reduced: hold at once, then ending and done after 200 ms', async () => {
    const d = deferred();
    const { set } = mount(false, d);
    await resolveWith(d, true);
    expect(latest.phase).toBe('hold');
    expect(latest.reduced).toBe(true);
    set(true);
    expect(latest.phase).toBe('ending');
    tick(199);
    expect(latest.phase).toBe('ending');
    tick(1);
    expect(latest.phase).toBe('done');
  });

  it('ready going false during ending still reaches done', async () => {
    const d = deferred();
    const { set } = mount(true, d);
    await resolveWith(d, false);
    tick(740);
    expect(latest.phase).toBe('ending');
    set(false);
    expect(latest.phase).toBe('ending');
    tick(1000);
    expect(latest.phase).toBe('done');
  });

  it('a rejected reader is treated as not reduced', async () => {
    const d = deferred();
    mount(true, d);
    await act(async () => {
      d.reject(new Error('boom'));
      await d.promise.catch(() => undefined);
    });
    expect(latest.phase).toBe('bars');
    expect(latest.reduced).toBe(false);
  });

  it('clears timers on unmount', async () => {
    const d = deferred();
    const baseline = jest.getTimerCount();
    const { r } = mount(true, d);
    await resolveWith(d, false);
    const running = jest.getTimerCount();
    expect(running).toBeGreaterThan(baseline);
    act(() => r.unmount());
    expect(jest.getTimerCount()).toBeLessThan(running);
  });
});
