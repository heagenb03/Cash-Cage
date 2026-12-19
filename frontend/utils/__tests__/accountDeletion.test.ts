import { resolveUnfinishedDeletion, runAccountDeletion } from '@/utils/accountDeletion';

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
    unresolved: jest.fn(),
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

describe('runAccountDeletion reports an undetermined outcome', () => {
  it('calls unresolved when it cannot tell', async () => {
    const { deps } = make({
      callDelete: jest.fn(async () => { throw new Error('x'); }),
      accountGone: jest.fn(async () => undefined),
    });
    await expect(runAccountDeletion('u1', deps)).rejects.toThrow('x');
    expect(deps.unresolved).toHaveBeenCalledTimes(1);
  });

  it('calls unresolved when accountGone throws', async () => {
    const { deps } = make({
      callDelete: jest.fn(async () => { throw new Error('x'); }),
      accountGone: jest.fn(async () => { throw new Error('reload'); }),
    });
    await expect(runAccountDeletion('u1', deps)).rejects.toThrow('x');
    expect(deps.unresolved).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('does not call unresolved when accountGone is %s', async gone => {
    const { deps } = make({
      callDelete: jest.fn(async () => { throw new Error('x'); }),
      accountGone: jest.fn(async () => gone),
    });
    await runAccountDeletion('u1', deps).catch(() => {});
    expect(deps.unresolved).not.toHaveBeenCalled();
  });
});

describe('resolveUnfinishedDeletion', () => {
  const deps = (gone: () => Promise<boolean | undefined>) => {
    const order: string[] = [];
    return {
      order,
      d: {
        accountGone: jest.fn(gone),
        cancel: jest.fn(() => { order.push('cancel'); }),
        signOut: jest.fn(async () => { order.push('signOut'); }),
        purge: jest.fn(async () => { order.push('purge'); }),
      },
    };
  };

  it('finishes the deletion when the account is gone', async () => {
    const { d, order } = deps(async () => true);
    await expect(resolveUnfinishedDeletion('u1', d)).resolves.toBe('gone');
    expect(order).toEqual(['signOut', 'purge']);
    expect(d.purge).toHaveBeenCalledWith('u1');
  });

  it('cancels the deletion when the account still exists', async () => {
    const { d, order } = deps(async () => false);
    await expect(resolveUnfinishedDeletion('u1', d)).resolves.toBe('exists');
    expect(order).toEqual(['cancel']);
  });

  it('does nothing when it still cannot tell', async () => {
    const { d, order } = deps(async () => undefined);
    await expect(resolveUnfinishedDeletion('u1', d)).resolves.toBe('unknown');
    expect(order).toEqual([]);
  });

  it('treats an accountGone throw as cannot tell', async () => {
    const { d, order } = deps(async () => { throw new Error('reload'); });
    await expect(resolveUnfinishedDeletion('u1', d)).resolves.toBe('unknown');
    expect(order).toEqual([]);
  });

  it('a purge failure is logged and still reports gone', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { d } = deps(async () => true);
    d.purge.mockImplementationOnce(async () => { throw new Error('p'); });
    await expect(resolveUnfinishedDeletion('u1', d)).resolves.toBe('gone');
    warn.mockRestore();
  });
});

describe('askGoneWithBackoff', () => {
  const { askGoneWithBackoff, GONE_RECHECK_DELAYS_MS } = require('@/utils/accountDeletion');
  const run = (answers: any[], stillCurrent: () => boolean = () => true) => {
    const delays: number[] = [];
    let i = 0;
    const ask = jest.fn(async () => {
      const a = answers[i++];
      if (a instanceof Error) throw a;
      return a;
    });
    const promise = askGoneWithBackoff(ask, {
      sleep: async (ms: number) => {
        delays.push(ms);
      },
      stillCurrent,
    });
    return { ask, delays, promise };
  };

  it('uses the documented delays', () => {
    expect([...GONE_RECHECK_DELAYS_MS]).toEqual([2000, 5000, 15000, 30000, 60000]);
  });

  it('returns true as soon as an answer is true', async () => {
    const { ask, delays, promise } = run([false, false, true]);
    expect(await promise).toBe(true);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([2000, 5000, 15000]);
  });

  it('returns false after every ask says false', async () => {
    const { ask, promise } = run([false, false, false, false, false]);
    expect(await promise).toBe(false);
    expect(ask).toHaveBeenCalledTimes(5);
  });

  it('returns undefined without asking again once stillCurrent turns false', async () => {
    let calls = 0;
    const { ask, promise } = run([false, false, false], () => ++calls <= 2);
    expect(await promise).toBeUndefined();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('counts a throwing ask as undefined and keeps going', async () => {
    const { ask, promise } = run([new Error('x'), true]);
    expect(await promise).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });
});
