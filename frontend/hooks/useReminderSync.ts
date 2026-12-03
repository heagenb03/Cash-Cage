import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { AppStateLike } from '@/hooks/useReviewOnOpen';
import { loadReminderState, saveReminderState } from '@/services/reminderPrefs';
import {
  cancelAllReminders,
  rebuildReminders,
  type NotifDeps,
} from '@/services/reminderScheduler';
import { getSavedPlayers } from '@/services/savedPlayersService';
import type { Game } from '@/types/game';

function toMs(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const ms = v instanceof Date ? v.getTime() : new Date(v as string | number).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function latestCompletionMs(games: Game[]): number | null {
  let best: number | null = null;
  for (const g of games) {
    if (g.status !== 'completed') continue;
    const ms = toMs(g.createdAt);
    if (ms !== null && (best === null || ms > best)) best = ms;
  }
  return best;
}

export interface RefreshOptions {
  deps?: Partial<NotifDeps>;
  now?: number;
  /** Checked right before rebuilding; false skips it (the account changed meanwhile). */
  isCurrent?: () => boolean;
}

/** Reloads this account's reminder state and reschedules. Never throws. */
export async function refreshReminders(
  uid: string,
  games: Game[],
  opts: RefreshOptions = {},
): Promise<void> {
  try {
    const loaded = await loadReminderState(uid);
    const fill = loaded.lastCompletionAt === null ? latestCompletionMs(games) : null;
    const state = {
      ...loaded,
      lastCompletionAt: fill ?? loaded.lastCompletionAt,
      variant: loaded.variant + 1,
    };
    await saveReminderState(uid, state);
    let savedPlayerCount = 0;
    try {
      savedPlayerCount = (await getSavedPlayers(uid)).length;
    } catch {
      savedPlayerCount = 0;
    }
    if (opts.isCurrent && !opts.isCurrent()) return;
    await rebuildReminders(
      { uid, state, savedPlayerCount, now: opts.now ?? Date.now() },
      opts.deps,
    );
  } catch (e) {
    console.warn('[reminders] refresh failed', e);
  }
}

/**
 * Keeps scheduled reminders in step with the signed-in account: cancels on any uid change,
 * rebuilds once games are loaded and on every background -> active. All work runs through one
 * promise chain, and a refresh re-checks the uid before it schedules, so the outgoing
 * account's notifications can never land after the incoming account's cancel.
 */
export function useReminderSync(params: {
  uid: string | null;
  gamesLoaded: boolean;
  games: Game[];
  appStateSource?: AppStateLike;
  deps?: Partial<NotifDeps>;
}): void {
  const { uid, gamesLoaded, games, appStateSource = AppState, deps } = params;

  const uidRef = useRef(uid);
  const gamesRef = useRef(games);
  const loadedRef = useRef(gamesLoaded);
  const depsRef = useRef(deps);
  uidRef.current = uid;
  gamesRef.current = games;
  loadedRef.current = gamesLoaded;
  depsRef.current = deps;

  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const enqueue = (task: () => Promise<void>) => {
    chainRef.current = chainRef.current.then(task).catch((e) => {
      console.warn('[reminders] sync task failed', e);
    });
  };

  const enqueueRefresh = (forUid: string) =>
    enqueue(() =>
      refreshReminders(forUid, gamesRef.current, {
        deps: depsRef.current,
        isCurrent: () => uidRef.current === forUid,
      }),
    );

  // Declared before the refresh effect so a uid change cancels first.
  useEffect(() => {
    enqueue(() => cancelAllReminders(depsRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  useEffect(() => {
    if (uid && gamesLoaded) enqueueRefresh(uid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, gamesLoaded]);

  const wasBackgroundedRef = useRef(appStateSource.currentState === 'background');
  useEffect(() => {
    const sub = appStateSource.addEventListener('change', (next) => {
      if (next === 'background') wasBackgroundedRef.current = true;
      if (next === 'active' && wasBackgroundedRef.current) {
        wasBackgroundedRef.current = false;
        const current = uidRef.current;
        if (current && loadedRef.current) enqueueRefresh(current);
      }
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appStateSource]);
}
