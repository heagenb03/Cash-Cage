import { currencyForRegion } from '@/utils/regionCurrency';

describe('currencyForRegion', () => {
  it.each([
    ['NOK', 'NOK'],
    ['eur', 'EUR'],
    [' GBP ', 'GBP'],
    ['AED', 'AED'],
    ['DOP', 'USD'],
    ['LAK', 'USD'],
    ['NZD', 'USD'],
    ['', 'USD'],
    ['toString', 'USD'],
  ])('%j -> %s', (input, expected) => {
    expect(currencyForRegion(input)).toBe(expected);
  });

  it('null and undefined fall back to USD', () => {
    expect(currencyForRegion(null)).toBe('USD');
    expect(currencyForRegion(undefined)).toBe('USD');
  });
});

describe('deviceCurrency', () => {
  afterEach(() => {
    jest.resetModules();
    jest.dontMock('expo-localization');
  });

  function withLocalization(factory: () => unknown): string {
    let result = '';
    jest.isolateModules(() => {
      jest.doMock('expo-localization', factory);
      result = require('@/utils/regionCurrency').deviceCurrency();
    });
    return result;
  }

  it('uses the region currency even when the language is US English', () => {
    expect(
      withLocalization(() => ({
        getLocales: () => [{ currencyCode: 'SEK', regionCode: 'SE', languageTag: 'en-US' }],
      })),
    ).toBe('SEK');
  });

  it('an empty locale list gives USD', () => {
    expect(withLocalization(() => ({ getLocales: () => [] }))).toBe('USD');
  });

  it('a null currency gives USD', () => {
    expect(withLocalization(() => ({ getLocales: () => [{ currencyCode: null }] }))).toBe('USD');
  });

  it('getLocales throwing gives USD', () => {
    expect(
      withLocalization(() => ({
        getLocales: () => {
          throw new Error('boom');
        },
      })),
    ).toBe('USD');
  });

  it('a missing native module (require throws) gives USD', () => {
    expect(
      withLocalization(() => {
        throw new Error("Cannot find native module 'ExpoLocalization'");
      }),
    ).toBe('USD');
  });
});
