import { fetchUserDocFor, UserDocFetchDeps } from '@/services/userDocFetch';

function makeDeps(read: UserDocFetchDeps['read'], initialCurrent: string | null = 'u1') {
  const state = { current: initialCurrent };
  const deps = {
    read: jest.fn(read),
    isCurrent: jest.fn((uid: string) => state.current === uid),
    apply: jest.fn(),
    wait: jest.fn(() => Promise.resolve()),
  } satisfies UserDocFetchDeps;
  return { deps, state };
}

const snap = (data: Record<string, unknown> | null) => ({
  exists: () => data !== null,
  data: () => data ?? {},
});

describe('fetchUserDocFor', () => {
  it('found applies when still current', async () => {
    const data = { tier: 'pro' };
    const { deps } = makeDeps(() => Promise.resolve(snap(data)));
    await fetchUserDocFor('u1', deps);
    expect(deps.apply).toHaveBeenCalledTimes(1);
    expect(deps.apply).toHaveBeenCalledWith('u1', { kind: 'found', data });
  });

  it('found is dropped after a user switch', async () => {
    const { deps, state } = makeDeps(() => {
      state.current = 'u2';
      return Promise.resolve(snap({ tier: 'pro' }));
    });
    await fetchUserDocFor('u1', deps);
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it('maps a missing doc', async () => {
    const { deps } = makeDeps(() => Promise.resolve(snap(null)));
    await fetchUserDocFor('u1', deps);
    expect(deps.apply).toHaveBeenCalledWith('u1', { kind: 'missing' });
  });

  it('maps unavailable to offline', async () => {
    const { deps } = makeDeps(() => Promise.reject({ code: 'unavailable' }));
    await fetchUserDocFor('u1', deps);
    expect(deps.apply).toHaveBeenCalledWith('u1', { kind: 'offline' });
  });

  it('maps any other failure to error', async () => {
    const err = { code: 'internal' };
    const { deps } = makeDeps(() => Promise.reject(err));
    await fetchUserDocFor('u1', deps);
    expect(deps.apply).toHaveBeenCalledWith('u1', { kind: 'error', error: err });
  });

  it('permission-denied retries up to 4 times', async () => {
    const err = { code: 'permission-denied' };
    const { deps } = makeDeps(() => Promise.reject(err));
    await fetchUserDocFor('u1', deps);
    expect(deps.read).toHaveBeenCalledTimes(5);
    expect(deps.wait.mock.calls).toEqual([[1000], [2000], [3000], [4000]]);
    expect(deps.apply).toHaveBeenCalledTimes(1);
    expect(deps.apply).toHaveBeenCalledWith('u1', { kind: 'error', error: err });
  });

  it('no retry after a user switch', async () => {
    const { deps, state } = makeDeps(() => Promise.reject({ code: 'permission-denied' }));
    deps.wait.mockImplementation(() => {
      state.current = 'u2';
      return Promise.resolve();
    });
    await fetchUserDocFor('u1', deps);
    expect(deps.read).toHaveBeenCalledTimes(1);
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it('sign-out drops the result', async () => {
    const { deps, state } = makeDeps(() => {
      state.current = null;
      return Promise.resolve(snap({ tier: 'pro' }));
    });
    await fetchUserDocFor('u1', deps);
    expect(deps.apply).not.toHaveBeenCalled();
  });
});
