import { Platform } from 'react-native';

export const APP_STORE_URL = 'https://apps.apple.com/app/id6759301097';

/**
 * Cash Cage has no Play listing yet, so this URL 404s until it is published on Play. Kept anyway (Heagen's call,
 * 2.1.2 item 6): only the emulator and Android dev builds reach the update screen today.
 */
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.heagenb03.CashCage';

/** Store link and button label for the update-required screen. Any OS but Android gets the App Store. */
export function updateStoreLink(os: string = Platform.OS): { url: string; label: string } {
  return os === 'android'
    ? { url: PLAY_STORE_URL, label: 'Update in Google Play' }
    : { url: APP_STORE_URL, label: 'Update in the App Store' };
}
