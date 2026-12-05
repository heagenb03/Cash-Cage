import { Platform } from 'react-native';

import { updateReminderState } from '@/hooks/useReminderSync';
import { applyFirstCompletion } from '@/services/reminderPrefs';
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
    await updateReminderState(uid, games, (s) => applyFirstCompletion(s, now()));
  } catch (e) {
    console.warn('[reminders] recording completion failed', e);
  }
}

/**
 * Whether a completion should feed the reminder ask: only a game's first
 * completion. A reopened game never counts again (bug-658), even though
 * reopening clears statsCounted.
 */
export function shouldRecordFirstCompletion(
  game: Pick<Game, 'reopened'>,
  alreadyCounted: boolean,
): boolean {
  return !alreadyCounted && game.reopened !== true;
}
