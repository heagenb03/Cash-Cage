import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/services/savedPlayersService', () => ({
  loadSavedPlayers: jest.fn(() => Promise.resolve([])),
}));

import { useSavedPlayersLoad } from '@/hooks/useSavedPlayersLoad';
import { loadSavedPlayers } from '@/services/savedPlayersService';

const mockLoad = loadSavedPlayers as jest.Mock;
let api!: ReturnType<typeof useSavedPlayersLoad>;
function Probe({ uid }: { uid: string | null }) {
  api = useSavedPlayersLoad(uid);
  return null;
}
const signalOf = (call: number): AbortSignal => mockLoad.mock.calls[call][2];

async function mount(uid: string | null) {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<Probe uid={uid} />);
  });
  return r;
}

beforeEach(() => {
  mockLoad.mockReset();
  mockLoad.mockImplementation(() => Promise.resolve([]));
});

describe('useSavedPlayersLoad (bug-576 review: no wait outlives its screen or uid)', () => {
  it('passes the uid and a live signal', async () => {
    await mount('u1');
    api.load(jest.fn());
    expect(mockLoad).toHaveBeenCalledWith('u1', expect.any(Function), expect.any(AbortSignal));
    expect(signalOf(0).aborted).toBe(false);
  });

  it('a new load aborts the previous one', async () => {
    await mount('u1');
    api.load(jest.fn());
    api.load(jest.fn());
    expect(signalOf(0).aborted).toBe(true);
    expect(signalOf(1).aborted).toBe(false);
  });

  it('a uid change aborts the pending load', async () => {
    const r = await mount('u1');
    api.load(jest.fn());
    await act(async () => {
      r.update(<Probe uid="u2" />);
    });
    expect(signalOf(0).aborted).toBe(true);
  });

  it('unmount aborts the pending load', async () => {
    const r = await mount('u1');
    api.load(jest.fn());
    await act(async () => {
      r.unmount();
    });
    expect(signalOf(0).aborted).toBe(true);
  });

  it('abort() cancels the pending load (blur)', async () => {
    await mount('u1');
    api.load(jest.fn());
    api.abort();
    expect(signalOf(0).aborted).toBe(true);
  });

  it('does nothing without a uid', async () => {
    await mount(null);
    await expect(api.load(jest.fn())).resolves.toBeUndefined();
    expect(mockLoad).not.toHaveBeenCalled();
  });
});
