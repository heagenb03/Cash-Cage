import { Platform } from 'react-native';

import { refreshReminders } from '@/hooks/useReminderSync';
import {
  applyFirstCompletion,
  loadReminderState,
  saveReminderState,
} from '@/services/reminderPrefs';
import type { Game } from '@/types/game';

/**
 * A game was completed for the first time: record it for the reminder offer,
 * then reschedule. iOS only. Never throws.
 */
export async function recordFirstCompletion(
  uid: string,
  games: Game[],
  platformOS: string = Platform.OS,
  now: () => number = Date.now,
): Promise<void> {
  if (platformOS !== 'ios') return;
  try {
    const state = await loadReminderState(uid);
    await saveReminderState(uid, applyFirstCompletion(state, now()));
    await refreshReminders(uid, games);
  } catch (e) {
    console.warn('[reminders] recording completion failed', e);
  }
}
