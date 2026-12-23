import type { ActivityEntry, Game } from '../types/game';

/** Entries stop being appended at this count; old entries are never dropped. */
export const ACTIVITY_LOG_CAP = 1000;

export function isActivityFull(activity: readonly unknown[] | undefined): boolean {
  return (activity?.length ?? 0) >= ACTIVITY_LOG_CAP;
}

/**
 * Appends one entry to `game.activity`. Replaces the array (never push):
 * GameContext shallow-clones games and memo'd screens keep the old array.
 * No-op once the log holds ACTIVITY_LOG_CAP entries.
 */
export function appendActivity(
  game: Game,
  entry: Omit<ActivityEntry, 'id' | 'at'>,
  now?: Date,
): void {
  if (isActivityFull(game.activity)) return;

  const defined = Object.fromEntries(
    Object.entries(entry).filter(([, value]) => value !== undefined),
  ) as Omit<ActivityEntry, 'id' | 'at'>;

  game.activity = [
    ...(game.activity ?? []),
    {
      ...defined,
      id: `act_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      at: now ?? new Date(),
    },
  ];
}
