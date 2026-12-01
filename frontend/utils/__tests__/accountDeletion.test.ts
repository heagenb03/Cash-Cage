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
  });

  it('cancels and rethrows when the callable rejects, without signing out or purging', async () => {
    const boom = new Error('x');
    const { deps, order } = make({ callDelete: jest.fn(async () => { throw boom; }) });
    await expect(runAccountDeletion('u1', deps)).rejects.toBe(boom);
    expect(order).toEqual(['begin', 'cancel']);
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
