import { canChangeCurrency } from '../currencyChangeGate';

describe('canChangeCurrency', () => {
  it('is false while games are still loading (the stamp would see an empty list)', () => {
    expect(canChangeCurrency(true, true)).toBe(false);
  });

  it('is false before the currency is ready (the old currency is only a guess)', () => {
    expect(canChangeCurrency(false, false)).toBe(false);
  });

  it('is true once games have loaded and the currency is ready', () => {
    expect(canChangeCurrency(false, true)).toBe(true);
  });
});
