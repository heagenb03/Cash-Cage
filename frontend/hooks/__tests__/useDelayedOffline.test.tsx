import React from 'react';
import { AppState } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

import { OFFLINE_BANNER_DELAY_MS, useDelayedOffline, useOutageId } from '@/hooks/useDelayedOffline';

let value = false;
let outageId = -1;
function Probe({ isOnline }: { isOnline: boolean }) {
  value = useDelayedOffline(isOnline);
  outageId = useOutageId(isOnline, value);
  return null;
}

let appStateListener: ((state: string) => void) | null = null;
const removeMock = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  appStateListener = null;
  removeMock.mockClear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _type: string,
    listener: (state: string) => void,
  ) => {
    appStateListener = listener;
    return { remove: removeMock };
  }) as any);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function mount(isOnline: boolean) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Probe isOnline={isOnline} />);
  });
  return r;
}
const setOnline = (r: TestRenderer.ReactTestRenderer, isOnline: boolean) =>
  act(() => {
    r.update(<Probe isOnline={isOnline} />);
  });
const advance = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms);
  });

describe('useDelayedOffline', () => {
  it('exports a 4 s default delay', () => {
    expect(OFFLINE_BANNER_DELAY_MS).toBe(4000);
  });

  it('stays false for an offline blip under 4 s', () => {
    const r = mount(true);
    setOnline(r, false);
    advance(3999);
    expect(value).toBe(false);
    setOnline(r, true);
    expect(value).toBe(false);
    advance(10000);
    expect(value).toBe(false);
  });

  it('turns true after 4 s offline', () => {
    const r = mount(true);
    setOnline(r, false);
    advance(4000);
    expect(value).toBe(true);
  });

  it('online hides at once', () => {
    const r = mount(true);
    setOnline(r, false);
    advance(4000);
    expect(value).toBe(true);
    setOnline(r, true);
    expect(value).toBe(false);
  });

  it('foreground restarts the count', () => {
    const r = mount(true);
    setOnline(r, false);
    advance(3000);
    act(() => appStateListener?.('active'));
    advance(3000);
    expect(value).toBe(false);
    advance(1000);
    expect(value).toBe(true);
  });

  it('starts false when mounted offline', () => {
    mount(false);
    expect(value).toBe(false);
    advance(4000);
    expect(value).toBe(true);
  });

  it('removes the AppState listener on unmount', () => {
    const r = mount(false);
    act(() => r.unmount());
    expect(removeMock).toHaveBeenCalled();
  });
});

describe('useOutageId', () => {
  it('a blip under 4 s does not change the outageId', () => {
    const r = mount(true);
    const id = outageId;
    setOnline(r, false);
    advance(3999);
    setOnline(r, true);
    advance(10000);
    expect(outageId).toBe(id);
  });

  it('a foreground restart during one outage keeps the same outageId', () => {
    const r = mount(true);
    setOnline(r, false);
    advance(4000);
    expect(value).toBe(true);
    const id = outageId;
    expect(id).toBeGreaterThan(0);
    act(() => appStateListener?.('active'));
    expect(value).toBe(false);
    advance(4000);
    expect(value).toBe(true);
    expect(outageId).toBe(id);
  });

  it('online then offline again gives a new outageId', () => {
    const r = mount(true);
    setOnline(r, false);
    advance(4000);
    const first = outageId;
    setOnline(r, true);
    expect(outageId).toBe(first);
    setOnline(r, false);
    advance(4000);
    expect(outageId).toBe(first + 1);
  });

  it('mounting offline counts one outage once the banner shows', () => {
    mount(false);
    expect(outageId).toBe(0);
    advance(4000);
    expect(outageId).toBe(1);
  });
});
