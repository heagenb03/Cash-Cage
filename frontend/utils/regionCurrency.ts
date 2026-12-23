import { CurrencyCode, DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from '@/constants/Currencies';

/**
 * Map a device currency code to a supported one. Anything the app doesn't
 * support (DOP, LAK, NZD, null, a prototype key) falls back to USD.
 */
export function currencyForRegion(code: string | null | undefined): CurrencyCode {
  if (typeof code !== 'string') return DEFAULT_CURRENCY;
  const upper = code.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(SUPPORTED_CURRENCIES, upper)
    ? (upper as CurrencyCode)
    : DEFAULT_CURRENCY;
}

/**
 * The currency of the device's region setting, for seeding a NEW account.
 * iOS reads the region (Locale.current), separate from the language; Android
 * has no separate region, so it is the first system language's country.
 *
 * `expo-localization` is required lazily inside the try: a build without the
 * native module throws on import, and a top-level import would take
 * firebaseService (and signup) down with it. Any failure gives USD.
 */
export function deviceCurrency(): CurrencyCode {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getLocales } = require('expo-localization') as typeof import('expo-localization');
    return currencyForRegion(getLocales()[0]?.currencyCode);
  } catch {
    return DEFAULT_CURRENCY;
  }
}
