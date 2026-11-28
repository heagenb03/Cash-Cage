import type { CurrencyCode } from '@/constants/Currencies';

/**
 * Whether the account currency may be changed right now. A change stamps the OLD
 * currency onto unstamped games first, so it must wait until the games have loaded
 * and the old currency came from a real source (`currencyReady`), not the default.
 * `remoteSettled` (GameContext) must also be true: on a fresh device the games list is
 * empty after the local read and only fills once the remote merge lands, so a pick before
 * then would stamp nothing and the merged unstamped games would take the NEW currency.
 */
export function canChangeCurrency(
  gamesLoading: boolean,
  currencyReady: boolean,
  remoteSettled: boolean,
): boolean {
  return !gamesLoading && currencyReady && remoteSettled;
}

export const CURRENCY_NOT_READY_ALERT = {
  title: 'Currency not changed',
  message: 'Your games are still loading. Try again in a moment.',
} as const;

export interface ApplyCurrencySelectionDeps {
  ready: boolean;
  current: CurrencyCode;
  stamp: (oldC: CurrencyCode, newC: CurrencyCode) => Promise<unknown>;
  setCurrency: (c: CurrencyCode) => Promise<void>;
  alert: (title: string, message: string) => void;
  warn: (msg: string, e: unknown) => void;
}

/**
 * Applies a currency pick. Refused with an alert until games have loaded and the
 * currency is real. Otherwise unstamped finished games get the OLD currency first
 * (a failed stamp is logged and must not block the change), then the new one is set.
 */
export async function applyCurrencySelection(
  code: CurrencyCode,
  deps: ApplyCurrencySelectionDeps,
): Promise<void> {
  if (!deps.ready) {
    deps.alert(CURRENCY_NOT_READY_ALERT.title, CURRENCY_NOT_READY_ALERT.message);
    return;
  }
  if (code !== deps.current) {
    try {
      await deps.stamp(deps.current, code);
    } catch (e) {
      deps.warn('stampCurrencyForChange failed; continuing with currency change', e);
    }
  }
  await deps.setCurrency(code);
}
