import { gameCurrencyCode, formattersFor } from '@/utils/gameCurrency';

describe('gameCurrencyCode', () => {
  it('uses the game stamp when supported', () => {
    expect(gameCurrencyCode({ currency: 'EUR' }, 'USD')).toBe('EUR');
  });
  it('falls back to the account for unstamped or empty stamps', () => {
    expect(gameCurrencyCode({}, 'GBP')).toBe('GBP');
    expect(gameCurrencyCode({ currency: '' }, 'GBP')).toBe('GBP');
  });
  it('falls back to the account for an unsupported stamp', () => {
    expect(gameCurrencyCode({ currency: 'XYZ' }, 'GBP')).toBe('GBP');
    expect(gameCurrencyCode({ currency: 'constructor' }, 'GBP')).toBe('GBP');
  });
  it('handles no game and no account', () => {
    expect(gameCurrencyCode(null, 'JPY')).toBe('JPY');
    expect(gameCurrencyCode(undefined, undefined)).toBe('USD');
    expect(gameCurrencyCode({ currency: 'XYZ' }, 'ABC')).toBe('USD');
  });
});

describe('formattersFor', () => {
  it('caches one bundle per code', () => {
    expect(formattersFor('EUR')).toBe(formattersFor('EUR'));
  });
  it('formats in the code currency', () => {
    expect(formattersFor('EUR').formatAmount(5)).toContain('€');
    expect(formattersFor('EUR').meta.code).toBe('EUR');
  });
});
