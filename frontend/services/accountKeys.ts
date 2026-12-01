import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  SAVED_PLAYER_NAMES_KEY_BASE,
  SAVED_PLAYER_TOMBSTONES_KEY_BASE,
} from '@/services/savedPlayersService';
import { forgetTierCacheMemo, TIER_CACHE_KEY } from '@/services/tierCache';
import { PREF_KEYS, prefKeyFor } from '@/services/userPrefsService';
import { LAST_OFFERED_KEY_BASE } from '@/utils/clipboardHandoff';

/**
 * Every AsyncStorage key that belongs to ONE account (`<base>:<uid>`). Account
 * deletion removes them all, so a new account on the same uid-less device starts
 * clean. Games keys are not here: they are device-wide and cleared by
 * `StorageService.clearAll()` on user switch.
 */
export const ACCOUNT_KEY_BASES: readonly string[] = [
  ...Object.values(PREF_KEYS),
  TIER_CACHE_KEY,
  SAVED_PLAYER_NAMES_KEY_BASE,
  SAVED_PLAYER_TOMBSTONES_KEY_BASE,
  LAST_OFFERED_KEY_BASE,
  // Retired and unread; may still sit in storage on older installs.
  'cc.accountSectionsExpanded',
];

export function accountKeysFor(uid: string): string[] {
  return ACCOUNT_KEY_BASES.map((base) => prefKeyFor(base, uid));
}

/** Removes every per-account key for `uid`. One failed removal never stops the rest. */
export async function purgeAccountLocalData(uid: string): Promise<void> {
  for (const key of accountKeysFor(uid)) {
    try {
      await AsyncStorage.removeItem(key);
    } catch (err) {
      console.warn('purgeAccountLocalData: removeItem failed', key, err);
    }
  }
  forgetTierCacheMemo(uid);
}
