import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

import {
  FOREGROUND_REFRESH_MIN_BACKGROUND_MS,
  useForegroundRefresh,
} from '@/hooks/useForegroundRefresh';
import type { AppStateLike } from '@/hooks/useReviewOnOpen';

function makeSource(initial = 'active') {
  let cb: ((s: string) => void) | null = null;
  const remove = jest.fn();
  const source: AppStateLike & { emit(s: string): void; remove: jest.Mock } = {
    currentState: initial,
    addEventListener: (_t, fn) => {
      cb = fn;
      return { remove };
    },
    emit(s: string) {
      source.currentState = s;
      cb?.(s);
    },
    remove,
  };
  return source;
}

let source = makeSource();
let clock = 0;
const now = () => clock;

function Probe({ enabled, onRefresh }: { enabled: boolean; onRefresh: () => void }) {
  useForegroundRefresh({ enabled, onRefresh, appStateSource: source, now });
  return null;
}

let renderer: TestRenderer.ReactTestRenderer;
function mount(enabled: boolean, onRefresh: () => void) {
  act(() => {
    renderer = TestRenderer.create(<Probe enabled={enabled} onRefresh={onRefresh} />);
  });
}
function at(ms: number, state: string) {
  clock = ms;
  act(() => source.emit(state));
}

beforeEach(() => {
  source = makeSource();
  clock = 0;
});

afterEach(() => {
  act(() => renderer?.unmount());
});

describe('useForegroundRefresh', () => {
  it('uses 30 s as the minimum background time', () => {
    expect(FOREGROUND_REFRESH_MIN_BACKGROUND_MS).toBe(30_000);
  });

  it('refreshes after 30 s in background', () => {
    const onRefresh = jest.fn();
    mount(true, onRefresh);
    at(0, 'background');
    at(30_000, 'active');
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh after 29.999 s', () => {
    const onRefresh = jest.fn();
    mount(true, onRefresh);
    at(0, 'background');
    at(29_999, 'active');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('inactive does not start the clock', () => {
    const onRefresh = jest.fn();
    mount(true, onRefresh);
    at(0, 'inactive');
    at(60_000, 'active');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('inactive between background and active keeps the clock', () => {
    const onRefresh = jest.fn();
    mount(true, onRefresh);
    at(0, 'background');
    at(10_000, 'inactive');
    at(40_000, 'active');
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes once per return, not again on a later active', () => {
    const onRefresh = jest.fn();
    mount(true, onRefresh);
    at(0, 'background');
    at(40_000, 'active');
    at(41_000, 'inactive');
    at(90_000, 'active');
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh when disabled, and the time is still cleared', () => {
    const onRefresh = jest.fn();
    mount(false, onRefresh);
    at(0, 'background');
    at(40_000, 'active');
    expect(onRefresh).not.toHaveBeenCalled();
    act(() => renderer.update(<Probe enabled onRefresh={onRefresh} />));
    at(80_000, 'active');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('uses the latest onRefresh', () => {
    const first = jest.fn();
    const second = jest.fn();
    mount(true, first);
    act(() => renderer.update(<Probe enabled onRefresh={second} />));
    at(0, 'background');
    at(30_000, 'active');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('removes its listener on unmount', () => {
    mount(true, jest.fn());
    act(() => renderer.unmount());
    expect(source.remove).toHaveBeenCalledTimes(1);
  });
});
