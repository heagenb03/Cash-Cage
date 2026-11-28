/**
 * Whether the account currency may be changed right now. A change stamps the OLD
 * currency onto unstamped games first, so it must wait until the games have loaded
 * and the old currency came from a real source (`currencyReady`), not the default.
 */
export function canChangeCurrency(gamesLoading: boolean, currencyReady: boolean): boolean {
  return !gamesLoading && currencyReady;
}
