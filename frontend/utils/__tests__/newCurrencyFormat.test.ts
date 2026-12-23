import { createCurrencyFormatters } from '@/utils/currencyFormat';
import type { CurrencyCode } from '@/constants/Currencies';

// The seven currencies added in 2.1.2. Expected strings are what Node's ICU
// produces for each currency's locale; NOK/SEK negatives use U+2212.
const CASES: Array<[CurrencyCode, string, string]> = [
  ['ILS', '₪1,234.50', '-₪1,234.50'],
  ['NOK', '1\u00a0234,50\u00a0kr', '\u22121\u00a0234,50\u00a0kr'],
  ['SEK', '1\u00a0234,50\u00a0kr', '\u22121\u00a0234,50\u00a0kr'],
  ['DKK', '1.234,50\u00a0kr.', '-1.234,50\u00a0kr.'],
  ['PLN', '1234,50\u00a0zł', '-1234,50\u00a0zł'],
  ['TRY', '₺1.234,50', '-₺1.234,50'],
  ['AED', 'AED\u00a01,234.50', '-AED\u00a01,234.50'],
];

describe('2.1.2 currency formatting', () => {
  it.each(CASES)('%s formats positive and negative amounts', (code, pos, neg) => {
    const { formatAmount } = createCurrencyFormatters(code);
    expect(formatAmount(1234.5)).toBe(pos);
    expect(formatAmount(-1234.5)).toBe(neg);
  });

  it.each(CASES)('%s output has Latin digits and no bidi marks', (code) => {
    const { formatAmount, formatAmountCompactScaled } = createCurrencyFormatters(code);
    for (const s of [formatAmount(-1234.5), formatAmount(98765.43), formatAmountCompactScaled(250000)]) {
      expect(s).not.toMatch(/[\u200e\u200f\u061c]/);
      expect(s).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
      expect(s).toMatch(/[0-9]/);
    }
  });
});
