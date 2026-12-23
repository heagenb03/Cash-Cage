export type CurrencyCode =
  | 'USD' | 'EUR' | 'GBP' | 'CAD' | 'AUD' | 'JPY' | 'INR' | 'BRL' | 'MXN' | 'CHF'
  | 'ILS' | 'NOK' | 'SEK' | 'DKK' | 'PLN' | 'TRY' | 'AED';

export interface CurrencyMeta {
  code: CurrencyCode;
  symbol: string;
  name: string;
  decimals: 0 | 2;
  locale: string;
}

export const SUPPORTED_CURRENCIES: Record<CurrencyCode, CurrencyMeta> = {
  USD: { code: 'USD', symbol: '$',  name: 'US Dollar',          decimals: 2, locale: 'en-US' },
  EUR: { code: 'EUR', symbol: '€',  name: 'Euro',               decimals: 2, locale: 'de-DE' },
  GBP: { code: 'GBP', symbol: '£',  name: 'British Pound',      decimals: 2, locale: 'en-GB' },
  CAD: { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar',   decimals: 2, locale: 'en-CA' },
  AUD: { code: 'AUD', symbol: 'A$', name: 'Australian Dollar',  decimals: 2, locale: 'en-AU' },
  JPY: { code: 'JPY', symbol: '¥',  name: 'Japanese Yen',       decimals: 0, locale: 'ja-JP' },
  INR: { code: 'INR', symbol: '₹',  name: 'Indian Rupee',       decimals: 2, locale: 'en-IN' },
  BRL: { code: 'BRL', symbol: 'R$', name: 'Brazilian Real',     decimals: 2, locale: 'pt-BR' },
  MXN: { code: 'MXN', symbol: 'MX$', name: 'Mexican Peso',     decimals: 2, locale: 'es-MX' },
  CHF: { code: 'CHF', symbol: 'Fr', name: 'Swiss Franc',        decimals: 2, locale: 'de-CH' },
  // 2.1.2. Locales are chosen for Latin digits and no bidi control marks in the
  // output (he-IL and ar-AE insert RLM marks; ar-AE also gives Arabic digits).
  ILS: { code: 'ILS', symbol: '₪',  name: 'Israeli New Shekel', decimals: 2, locale: 'en-IL' },
  NOK: { code: 'NOK', symbol: 'kr', name: 'Norwegian Krone',    decimals: 2, locale: 'nb-NO' },
  SEK: { code: 'SEK', symbol: 'kr', name: 'Swedish Krona',      decimals: 2, locale: 'sv-SE' },
  DKK: { code: 'DKK', symbol: 'kr', name: 'Danish Krone',       decimals: 2, locale: 'da-DK' },
  PLN: { code: 'PLN', symbol: 'zł', name: 'Polish Złoty',       decimals: 2, locale: 'pl-PL' },
  TRY: { code: 'TRY', symbol: '₺',  name: 'Turkish Lira',       decimals: 2, locale: 'tr-TR' },
  AED: { code: 'AED', symbol: 'AED', name: 'UAE Dirham',        decimals: 2, locale: 'en-AE' },
};

export const DEFAULT_CURRENCY: CurrencyCode = 'USD';
