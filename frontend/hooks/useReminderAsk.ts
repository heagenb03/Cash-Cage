import { useCallback, useEffect, useRef, useState } from 'react';

import { updateReminderState } from '@/hooks/useReminderSync';
import {
  applyOfferResult,
  loadReminderState,
  shouldShowAsk,
} from '@/services/reminderPrefs';
import { defaultNotifDeps, type NotifDeps } from '@/services/reminderScheduler';
import type { Game } from '@/types/game';
import { getLastReviewPromptAt } from '@/utils/reviewPrompt';
import { suggestReminderTime, type ReminderTime } from '@/utils/reminderSchedule';

export const REMINDER_ASK_DELAY_MS = 500;
/** The ask waits for a later open when the review prompt was requested this recently. */
export const REMINDER_AFTER_REVIEW_GAP_MS = 10 * 60_000;

/**
 * The one-time "game night reminder" ask on Home (iOS only). Re-evaluates on every Home focus gain
 * and when games finish loading; shows 500 ms after a positive decision, never if Home blurs first.
 * `blocking` holds the review prompt off for the open: true from mount (iOS, signed in) until the
 * first state read resolves, then only while the sheet is visible or about to show.
 */
export function useReminderAsk(params: {
  uid: string | null;
  focused: boolean;
  games: Game[];
  gamesLoaded: boolean;
  deps?: Partial<NotifDeps>;
}): {
  visible: boolean;
  blocking: boolean;
  /** True while the sheet is pending or visible; lets the review prompt consume this open. */
  tookOpen: boolean;
  suggestion: ReminderTime;
  accept(times: ReminderTime[]): Promise<void>;
  notNow(): Promise<void>;
} {
  const { uid, focused, games, gamesLoaded, deps } = params;
  const gamesRef = useRef(games);
  const depsRef = useRef(deps);
  const uidRef = useRef(uid);
  gamesRef.current = games;
  depsRef.current = deps;
  uidRef.current = uid;

  const isIos = { ...defaultNotifDeps(), ...deps }.platformOS === 'ios';
  const enabled = isIos && uid !== null;

  const [checking, setChecking] = useState(true);
  const [pending, setPending] = useState(false);
  const [visible, setVisible] = useState(false);
  const [suggestion, setSuggestion] = useState<ReminderTime>(() => suggestReminderTime(games));
  const visibleRef = useRef(false);
  visibleRef.current = visible;
  const busyRef = useRef(false);

  // A uid change starts a fresh first read.
  const [lastUid, setLastUid] = useState(uid);
  if (lastUid !== uid) {
    setLastUid(uid);
    setChecking(true);
    setPending(false);
    setVisible(false);
  }

  useEffect(() => {
    if (!enabled || !focused || !gamesLoaded || visibleRef.current || busyRef.current) return;
    const forUid = uid as string;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    (async () => {
      try {
        const d = { ...defaultNotifDeps(), ...depsRef.current };
        const state = await loadReminderState(forUid);
        const permission = await d.getPermission();
        if (cancelled) return;
        if (shouldShowAsk(state, permission)) {
          // A review prompt just ran (share on the summary): leave askPending set for the next open.
          const lastReview = await getLastReviewPromptAt();
          if (cancelled) return;
          if (lastReview !== null && Date.now() - lastReview < REMINDER_AFTER_REVIEW_GAP_MS) {
            setPending(false);
            return;
          }
          setPending(true);
          timer = setTimeout(() => {
            timer = null;
            setSuggestion(suggestReminderTime(gamesRef.current));
            setVisible(true);
            setPending(false);
          }, REMINDER_ASK_DELAY_MS);
        } else {
          setPending(false);
        }
      } catch (e) {
        console.warn('[reminders] ask check failed', e);
        if (!cancelled) setPending(false);
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      setPending(false);
    };
  }, [enabled, focused, gamesLoaded, uid]);

  const finish = useCallback(
    async (result: 'accepted' | 'notNow' | 'iosDenied', times: ReminderTime[]): Promise<boolean> => {
      const forUid = uidRef.current;
      if (!forUid) return false;
      try {
        return await updateReminderState(
          forUid,
          gamesRef.current,
          (s) => applyOfferResult(s, result, times),
          { deps: depsRef.current },
        );
      } catch (e) {
        console.warn('[reminders] saving the ask result failed', e);
        return false;
      }
    },
    [],
  );

  const accept = useCallback(
    async (times: ReminderTime[]) => {
      if (busyRef.current) return;
      busyRef.current = true;
      try {
        let result: 'accepted' | 'iosDenied';
        try {
          const d = { ...defaultNotifDeps(), ...depsRef.current };
          result = (await d.requestPermission()) === 'granted' ? 'accepted' : 'iosDenied';
        } catch (e) {
          // Not the user's "Don't Allow": save nothing so the offer can return on a later focus.
          console.warn('[reminders] permission request failed', e);
          return;
        }
        // The answer is decided: hide the sheet now, not after the chained save + reschedule.
        setVisible(false);
        await finish(result, times);
      } finally {
        setVisible(false);
        busyRef.current = false;
      }
    },
    [finish],
  );

  const notNow = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      setVisible(false);
      await finish('notNow', [suggestReminderTime(gamesRef.current)]);
    } finally {
      setVisible(false);
      busyRef.current = false;
    }
  }, [finish]);

  return {
    visible,
    blocking: enabled && (checking || pending || visible),
    tookOpen: enabled && (pending || visible),
    suggestion,
    accept,
    notNow,
  };
}
