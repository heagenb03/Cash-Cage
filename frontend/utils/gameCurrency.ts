import { CurrencyCode, DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from '@/constants/Currencies';
import { Game } from '@/types/game';
import { CurrencyFormatters, createCurrencyFormatters } from '@/utils/currencyFormat';
import { resolveGameCurrency } from '@/utils/tableStats';

function isSupported(code: string | undefined): code is CurrencyCode {
  return !!code && Object.prototype.hasOwnProperty.call(SUPPORTED_CURRENCIES, code);
}

/**
 * The currency a game's amounts display in: its own stamp, else the account's,
 * and DEFAULT_CURRENCY when neither is a supported code (a stale or corrupt value
 * must not reach createCurrencyFormatters, which reads SUPPORTED_CURRENCIES[code]).
 */
export function gameCurrencyCode(
  game: { currency?: string } | null | undefined,
  accountCurrency: string | undefined,
): CurrencyCode {
  const account = accountCurrency ?? '';
  const resolved = game ? resolveGameCurrency(game as Game, account) : account;
  if (isSupported(resolved)) return resolved;
  return isSupported(account) ? account : DEFAULT_CURRENCY;
}

const formatterCache = new Map<CurrencyCode, CurrencyFormatters>();

/** One formatter bundle per currency for the life of the process. */
export function formattersFor(code: CurrencyCode): CurrencyFormatters {
  let bundle = formatterCache.get(code);
  if (!bundle) {
    bundle = createCurrencyFormatters(code);
    formatterCache.set(code, bundle);
  }
  return bundle;
}
