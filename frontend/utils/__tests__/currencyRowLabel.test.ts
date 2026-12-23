import { currencyRowLabel } from '@/utils/currencyFormat';
import { SUPPORTED_CURRENCIES } from '@/constants/Currencies';

describe('currencyRowLabel', () => {
  it('shows symbol then code', () => {
    expect(currencyRowLabel(SUPPORTED_CURRENCIES.USD)).toBe('$ USD');
    expect(currencyRowLabel(SUPPORTED_CURRENCIES.NOK)).toBe('kr NOK');
  });

  it('shows the code once when the symbol is the code', () => {
    expect(currencyRowLabel(SUPPORTED_CURRENCIES.AED)).toBe('AED');
  });
});
