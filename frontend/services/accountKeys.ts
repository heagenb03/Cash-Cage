import AsyncStorage from '@react-native-async-storage/async-storage';
import { USAGE_LAST_OPEN_KEY_BASE, USAGE_QUEUE_KEY_BASE } from '@/constants/usageEvents';
import {
  purgeSavedPlayersLocal,
  SAVED_PLAYER_NAMES_KEY_BASE,
  SAVED_PLAYER_TOMBSTONES_KEY_BASE,
} from '@/services/savedPlayersService';
import { GAMES_BACKUP_KEY_BASE } from '@/services/storageService';
import { forgetTierCacheMemo, TIER_CACHE_KEY } from '@/services/tierCache';
import { LEFTOVER_DISMISSED_KEY } from '@/services/leftoverDismissal';
import { REMINDER_PREF_KEY } from '@/services/reminderPrefs';
import { PREF_KEYS, prefKeyFor, UNSENT_PREF_KEY_BASES } from '@/services/userPrefsService';
import { LAST_OFFERED_KEY_BASE } from '@/utils/clipboardHandoff';

/**
 * Every AsyncStorage key that belongs to ONE account (`<base>:<uid>`). Account
 * deletion removes them all, so a new account on the same uid-less device starts
 * clean. The games list keys are not here: they are device-wide and cleared by
 * `StorageService.clearAll()` on user switch.
 */
export const ACCOUNT_KEY_BASES: readonly string[] = [
  ...Object.values(PREF_KEYS),
  ...UNSENT_PREF_KEY_BASES,
  TIER_CACHE_KEY,
  SAVED_PLAYER_NAMES_KEY_BASE,
  SAVED_PLAYER_TOMBSTONES_KEY_BASE,
  LAST_OFFERED_KEY_BASE,
  LEFTOVER_DISMISSED_KEY,
  REMINDER_PREF_KEY,
  GAMES_BACKUP_KEY_BASE,
  USAGE_QUEUE_KEY_BASE,
  USAGE_LAST_OPEN_KEY_BASE,
  // Retired and unread; may still sit in storage on older installs.
  'cc.accountSectionsExpanded',
];

export function accountKeysFor(uid: string): string[] {
  return ACCOUNT_KEY_BASES.map((base) => prefKeyFor(base, uid));
}

const SAVED_PLAYERS_BASES = new Set<string>([
  SAVED_PLAYER_NAMES_KEY_BASE,
  SAVED_PLAYER_TOMBSTONES_KEY_BASE,
]);

/**
 * Removes every per-account key for `uid`. One failed removal never stops the rest.
 * The saved-players keys go through savedPlayersService's write queue
 * (`purgeSavedPlayersLocal`), so an in-flight merge or edit cannot re-create them.
 */
export async function purgeAccountLocalData(uid: string): Promise<void> {
  const keys = ACCOUNT_KEY_BASES.filter((base) => !SAVED_PLAYERS_BASES.has(base)).map((base) =>
    prefKeyFor(base, uid),
  );
  // The unscoped games backup is written by a signed-out read; it holds the device's
  // games text, so an account delete removes it too.
  keys.push(GAMES_BACKUP_KEY_BASE);
  for (const key of keys) {
    try {
      await AsyncStorage.removeItem(key);
    } catch (err) {
      console.warn('purgeAccountLocalData: removeItem failed', key, err);
    }
  }
  await purgeSavedPlayersLocal(uid);
  forgetTierCacheMemo(uid);
}
