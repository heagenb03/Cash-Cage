import { runAccountDeletion } from '@/utils/accountDeletion';

const make = (over: Partial<Record<string, jest.Mock>> = {}) => {
  const order: string[] = [];
  const step = (n: string, impl?: () => Promise<void>) =>
    jest.fn(async () => {
      order.push(n);
      if (impl) await impl();
    });
  const deps = {
    begin: jest.fn(() => {
      order.push('begin');
    }),
    callDelete: step('callDelete'),
    signOut: step('signOut'),
    purge: step('purge'),
    cancel: jest.fn(() => {
      order.push('cancel');
    }),
    accountGone: jest.fn(async () => false),
    ...over,
  } as any;
  return { deps, order };
};

describe('runAccountDeletion', () => {
  it('begins before the callable and purges after sign-out', async () => {
    const { deps, order } = make();
    await runAccountDeletion('u1', deps);
    expect(order).toEqual(['begin', 'callDelete', 'signOut', 'purge']);
    expect(deps.purge).toHaveBeenCalledWith('u1');
    expect(deps.cancel).not.toHaveBeenCalled();
    expect(deps.accountGone).not.toHaveBeenCalled();
  });

  it('cancels and rethrows when the callable rejects, without signing out or purging', async () => {
    const boom = new Error('x');
    const { deps, order } = make({ callDelete: jest.fn(async () => { throw boom; }) });
    await expect(runAccountDeletion('u1', deps)).rejects.toBe(boom);
    expect(order).toEqual(['begin', 'cancel']);
    expect(deps.signOut).not.toHaveBeenCalled();
    expect(deps.purge).not.toHaveBeenCalled();
  });

  it('cancels and rethrows when the callable fails and the account still exists', async () => {
    const boom = new Error('x');
    const { deps, order } = make({
      callDelete: jest.fn(async () => { throw boom; }),
      accountGone: jest.fn(async () => false),
    });
    await expect(runAccountDeletion('u1', deps)).rejects.toBe(boom);
    expect(order).toEqual(['begin', 'cancel']);
    expect(deps.accountGone).toHaveBeenCalledTimes(1);
  });

  it('finishes the deletion when the callable fails but the account is gone', async () => {
    const { deps, order: o } = make({
      accountGone: jest.fn(async () => true),
    });
    deps.callDelete = jest.fn(async () => {
      o.push('callDelete');
      throw new Error('deadline-exceeded');
    });
    await expect(runAccountDeletion('u1', deps)).resolves.toBeUndefined();
    expect(o).toEqual(['begin', 'callDelete', 'signOut', 'purge']);
    expect(deps.purge).toHaveBeenCalledWith('u1');
    expect(deps.cancel).not.toHaveBeenCalled();
  });

  it('neither cancels nor purges when it cannot tell', async () => {
    const boom = new Error('x');
    const { deps } = make({
      callDelete: jest.fn(async () => { throw boom; }),
      accountGone: jest.fn(async () => undefined),
    });
    await expect(runAccountDeletion('u1', deps)).rejects.toBe(boom);
    expect(deps.cancel).not.toHaveBeenCalled();
    expect(deps.signOut).not.toHaveBeenCalled();
    expect(deps.purge).not.toHaveBeenCalled();
  });

  it('an accountGone throw counts as cannot tell', async () => {
    const boom = new Error('x');
    const { deps } = make({
      callDelete: jest.fn(async () => { throw boom; }),
      accountGone: jest.fn(async () => { throw new Error('reload exploded'); }),
    });
    await expect(runAccountDeletion('u1', deps)).rejects.toBe(boom);
    expect(deps.cancel).not.toHaveBeenCalled();
    expect(deps.signOut).not.toHaveBeenCalled();
    expect(deps.purge).not.toHaveBeenCalled();
  });

  it('a purge failure never surfaces', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { deps } = make({ purge: jest.fn(async () => { throw new Error('p'); }) });
    await expect(runAccountDeletion('u1', deps)).resolves.toBeUndefined();
    warn.mockRestore();
  });

  it('skips the purge without a uid', async () => {
    const { deps } = make();
    await runAccountDeletion(undefined, deps);
    expect(deps.purge).not.toHaveBeenCalled();
  });
});
