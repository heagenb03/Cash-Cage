import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { AppStateLike } from '@/hooks/useReviewOnOpen';
import {
  loadReminderState,
  saveReminderState,
  type ReminderState,
} from '@/services/reminderPrefs';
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

// The account the mounted ReminderSync hook is signed in as. undefined = no hook has reported
// yet (tests, or before its first render): unknown, so every uid is allowed. null = signed out:
// nothing may be saved or scheduled. The hook sets it synchronously in render, so a task queued
// for the outgoing account is skipped even though it was enqueued before the switch.
let activeUid: string | null | undefined;
const isStaleUid = (uid: string): boolean => activeUid !== undefined && activeUid !== uid;

// One chain for every reminder operation in the app, so direct callers of refreshReminders
// (Settings, Home, the game screen) can never interleave with each other or with the hook's cancels.
let chain: Promise<void> = Promise.resolve();
function enqueue(task: () => Promise<void>): Promise<void> {
  const run = chain.then(task).catch((e) => {
    console.warn('[reminders] sync task failed', e);
  });
  chain = run;
  return run;
}

/** Reloads this account's reminder state and reschedules. Serialized; never throws. */
export function refreshReminders(
  uid: string,
  games: Game[],
  opts: RefreshOptions = {},
): Promise<void> {
  return enqueue(async () => {
    await refreshNow(uid, games, opts);
  });
}

/**
 * Load -> transform -> save -> reschedule as ONE chained task, so no other refresh can interleave
 * between the read and the write. Every read-modify-write of reminder state must go through here.
 * Never throws; resolves true when the transformed state was saved (a later rebuild failure still
 * counts as saved), false when it was skipped (isCurrent) or the load/save failed.
 */
export function updateReminderState(
  uid: string,
  games: Game[],
  transform: (s: ReminderState) => ReminderState,
  opts: RefreshOptions = {},
): Promise<boolean> {
  let saved = false;
  return enqueue(async () => {
    saved = await refreshNow(uid, games, opts, transform);
  }).then(() => saved);
}

async function refreshNow(
  uid: string,
  games: Game[],
  opts: RefreshOptions,
  transform?: (s: ReminderState) => ReminderState,
): Promise<boolean> {
  let saved = false;
  try {
    if (isStaleUid(uid) || (opts.isCurrent && !opts.isCurrent())) return false;
    const loaded = await loadReminderState(uid);
    const base = transform ? transform(loaded) : loaded;
    const fill = base.lastCompletionAt === null ? latestCompletionMs(games) : null;
    const state = {
      ...base,
      lastCompletionAt: fill ?? base.lastCompletionAt,
      variant: base.variant + 1,
    };
    if (isStaleUid(uid) || (opts.isCurrent && !opts.isCurrent())) return false;
    await saveReminderState(uid, state);
    saved = true;
    let savedPlayerCount = 0;
    try {
      savedPlayerCount = (await getSavedPlayers(uid)).length;
    } catch {
      savedPlayerCount = 0;
    }
    if (isStaleUid(uid) || (opts.isCurrent && !opts.isCurrent())) return saved;
    await rebuildReminders(
      { uid, state, savedPlayerCount, now: opts.now ?? Date.now() },
      opts.deps,
    );
  } catch (e) {
    console.warn('[reminders] refresh failed', e);
  }
  return saved;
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
  activeUid = uid;
  gamesRef.current = games;
  loadedRef.current = gamesLoaded;
  depsRef.current = deps;

  const enqueueRefresh = (forUid: string) => {
    void refreshReminders(forUid, gamesRef.current, {
      deps: depsRef.current,
      isCurrent: () => uidRef.current === forUid,
    });
  };

  // No hook mounted means the active account is unknown again.
  useEffect(
    () => () => {
      activeUid = undefined;
    },
    [],
  );

  // Declared before the refresh effect so a uid change cancels first.
  useEffect(() => {
    void enqueue(() => cancelAllReminders(depsRef.current));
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
