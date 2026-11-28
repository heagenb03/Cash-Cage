import {
  CURRENCY_NOT_READY_ALERT,
  applyCurrencySelection,
  canChangeCurrency,
} from '../currencyChangeGate';

describe('canChangeCurrency', () => {
  it('is false while games are still loading (the stamp would see an empty list)', () => {
    expect(canChangeCurrency(true, true, true)).toBe(false);
  });

  it('is false before the currency is ready (the old currency is only a guess)', () => {
    expect(canChangeCurrency(false, false, true)).toBe(false);
  });

  it('is true once games have loaded and the currency is ready', () => {
    expect(canChangeCurrency(false, true, true)).toBe(true);
  });

  it('is false until the first remote merge has settled (fresh device: empty local read)', () => {
    expect(canChangeCurrency(false, true, false)).toBe(false);
  });
});

describe('applyCurrencySelection', () => {
  function makeDeps(overrides: Record<string, unknown> = {}) {
    const calls: string[] = [];
    const deps = {
      ready: true,
      current: 'USD' as const,
      stamp: jest.fn(async () => {
        calls.push('stamp');
      }),
      setCurrency: jest.fn(async () => {
        calls.push('set');
      }),
      alert: jest.fn(),
      warn: jest.fn(),
      ...overrides,
    };
    return { deps: deps as any, calls };
  }

  it('not ready: alerts with the exact copy and changes nothing', async () => {
    const { deps } = makeDeps({ ready: false });
    await applyCurrencySelection('EUR' as any, deps);
    expect(deps.alert).toHaveBeenCalledWith(
      'Currency not changed',
      'Your games are still loading. Try again in a moment.',
    );
    expect(CURRENCY_NOT_READY_ALERT.title).toBe('Currency not changed');
    expect(deps.stamp).not.toHaveBeenCalled();
    expect(deps.setCurrency).not.toHaveBeenCalled();
  });

  it('ready, new code: stamps then sets', async () => {
    const { deps, calls } = makeDeps();
    await applyCurrencySelection('EUR' as any, deps);
    expect(deps.stamp).toHaveBeenCalledWith('USD', 'EUR');
    expect(deps.setCurrency).toHaveBeenCalledWith('EUR');
    expect(calls).toEqual(['stamp', 'set']);
    expect(deps.alert).not.toHaveBeenCalled();
  });

  it('ready, same code: sets without stamping', async () => {
    const { deps } = makeDeps();
    await applyCurrencySelection('USD' as any, deps);
    expect(deps.stamp).not.toHaveBeenCalled();
    expect(deps.setCurrency).toHaveBeenCalledWith('USD');
  });

  it('stamp throws: warns and still sets', async () => {
    const err = new Error('boom');
    const { deps } = makeDeps({
      stamp: jest.fn(async () => {
        throw err;
      }),
    });
    await applyCurrencySelection('EUR' as any, deps);
    expect(deps.warn).toHaveBeenCalledWith(
      'stampCurrencyForChange failed; continuing with currency change',
      err,
    );
    expect(deps.setCurrency).toHaveBeenCalledWith('EUR');
  });
});
