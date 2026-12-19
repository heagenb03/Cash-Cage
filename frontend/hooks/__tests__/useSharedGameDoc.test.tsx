import React from 'react';
import { AppState } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

// sharedGameService imports firebaseService (Firestore init at import time).
// Only fetchSharedGame is used by the hook; it is driven by hand below.
const mockFetch = jest.fn();
jest.mock('@/services/sharedGameService', () => ({
  fetchSharedGame: (...args: any[]) => mockFetch(...args),
}));

import { useSharedGameDoc, SharedGameLoadState } from '@/hooks/useSharedGameDoc';
import { SHARED_GAME_SCHEMA } from '@/utils/sharedGameSnapshot';

type Deferred = { resolve: (v: any) => void; reject: (e: any) => void };
let pending: Deferred[] = [];

function docWith(label: string, schema = SHARED_GAME_SCHEMA): any {
  return {
    ownerUid: 'u1',
    createdAt: new Date(0),
    expiresAt: new Date(0),
    schema,
    snapshot: { gameName: label, settlements: [{ from: 'A', to: 'B', amount: 1 }] },
  };
}

let current: { state: SharedGameLoadState; refreshing: boolean; refresh: () => void };
function Probe({ shareId, canView }: { shareId: string | null; canView: boolean }) {
  current = useSharedGameDoc(shareId, canView);
  return null;
}

let appStateListener: ((state: string) => void) | null = null;
const removeMock = jest.fn();

beforeEach(() => {
  pending = [];
  appStateListener = null;
  removeMock.mockClear();
  mockFetch.mockReset();
  mockFetch.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
  );
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _type: string,
    listener: (state: string) => void,
  ) => {
    appStateListener = listener;
    return { remove: removeMock };
  }) as any);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Probe shareId="abcdefghij0123456789" canView />);
  });
  return r;
}

async function settle(i: number, how: 'resolve' | 'reject', value?: any) {
  await act(async () => {
    pending[i][how](value);
  });
}

async function mountReady(label = 'A') {
  const r = mount();
  await settle(0, 'resolve', docWith(label));
  return r;
}

const shownName = () =>
  current.state.status === 'ready' ? current.state.doc.snapshot.gameName : null;

function foreground(state = 'active') {
  act(() => {
    appStateListener?.(state);
  });
}

describe('useSharedGameDoc', () => {
  it('initial load resolves to ready', async () => {
    mount();
    expect(current.state.status).toBe('loading');
    await settle(0, 'resolve', docWith('A'));
    expect(shownName()).toBe('A');
  });

  it('initial null resolves to missing', async () => {
    mount();
    await settle(0, 'resolve', null);
    expect(current.state.status).toBe('missing');
  });

  it('initial rejection resolves to error', async () => {
    mount();
    await settle(0, 'reject', new Error('unavailable'));
    expect(current.state.status).toBe('error');
  });

  it('foreground refetch replaces the doc', async () => {
    await mountReady('A');
    foreground();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(current.refreshing).toBe(false);
    await settle(1, 'resolve', docWith('B'));
    expect(shownName()).toBe('B');
    expect(current.refreshing).toBe(false);
  });

  it('foreground while loading does not refetch', () => {
    mount();
    foreground();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('background state does not refetch', async () => {
    await mountReady();
    foreground('background');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('pull refresh sets refreshing, then replaces the doc', async () => {
    await mountReady('A');
    act(() => current.refresh());
    expect(current.refreshing).toBe(true);
    await settle(1, 'resolve', docWith('B'));
    expect(current.refreshing).toBe(false);
    expect(shownName()).toBe('B');
  });

  it('refresh rejection keeps the shown doc', async () => {
    await mountReady('A');
    act(() => current.refresh());
    await settle(1, 'reject', new Error('offline'));
    expect(shownName()).toBe('A');
    expect(current.refreshing).toBe(false);
  });

  it('refresh null shows missing', async () => {
    await mountReady('A');
    act(() => current.refresh());
    await settle(1, 'resolve', null);
    expect(current.state.status).toBe('missing');
  });

  it('refresh with a newer schema shows outdated', async () => {
    await mountReady('A');
    act(() => current.refresh());
    await settle(1, 'resolve', docWith('B', SHARED_GAME_SCHEMA + 1));
    expect(current.state.status).toBe('outdated');
  });

  it('ignores a stale response', async () => {
    await mountReady('A');
    act(() => current.refresh()); // fetch 2
    foreground(); // fetch 3
    expect(mockFetch).toHaveBeenCalledTimes(3);
    await settle(2, 'resolve', docWith('C'));
    await settle(1, 'resolve', docWith('B'));
    expect(shownName()).toBe('C');
    expect(current.refreshing).toBe(false);
  });

  it('removes the AppState listener on unmount', async () => {
    const r = await mountReady();
    act(() => r.unmount());
    expect(removeMock).toHaveBeenCalled();
  });
});
