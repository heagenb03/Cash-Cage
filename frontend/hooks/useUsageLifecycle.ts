import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { USAGE_LAST_OPEN_KEY_BASE, USAGE_LIMITS } from '@/constants/usageEvents';
import { deliverAppCheckFailures } from '@/services/appCheckFailures';
import { writeUsageEventBatch } from '@/services/firebaseService';
import { bindUsageUser, flushUsageEvents, registerUsageSender, track } from '@/services/usageEvents';
import { prefKeyFor } from '@/services/userPrefsService';
import { daysBetween, shouldStartSession } from '@/utils/usageSession';

// This file is the one place that imports both modules, so the logger never imports firebaseService.
registerUsageSender(writeUsageEventBatch);

/** Reads the stored last-open time, then writes `now`. Null without a uid or a stored value; never throws. */
async function readDaysSinceLastOpen(uid: string | null, now: number): Promise<number | null> {
  if (!uid) return null;
  const key = prefKeyFor(USAGE_LAST_OPEN_KEY_BASE, uid);
  let last: number | null = null;
  try {
    const raw = await AsyncStorage.getItem(key);
    const parsed = raw === null ? NaN : Number(raw);
    last = Number.isFinite(parsed) ? parsed : null;
  } catch {
    last = null;
  }
  try {
    await AsyncStorage.setItem(key, String(now));
  } catch {
    // Not fatal: the next open just reports no previous open.
  }
  return daysBetween(last, now);
}

/**
 * Usage-event lifecycle: binds the logger to the signed-in uid, logs app_open / app_background and
 * flushes on a timer while active. Call once, high in the tree, above any early return.
 * Binds ONLY when auth first resolves and when the uid changes (R8): a bind from an AppState
 * handler or the timer would unmute the logger mid account-deletion.
 */
export function useUsageLifecycle(uid: string | null, authResolved: boolean): void {
  const uidRef = useRef(uid);
  const resolvedRef = useRef(authResolved);
  uidRef.current = uid;
  resolvedRef.current = authResolved;

  const boundRef = useRef<{ uid: string | null } | null>(null);
  /** Set by the bind (layout effect), consumed by the flush (passive effect). */
  const flushPendingRef = useRef(false);
  const coldOpenedRef = useRef(false);
  const sessionStartRef = useRef<number | null>(null);
  const backgroundedAtRef = useRef<number | null>(null);

  const logOpen = useRef((cold: boolean): void => {
    const now = Date.now();
    sessionStartRef.current = now;
    void readDaysSinceLastOpen(uidRef.current, now).then((daysSinceLastOpen) => {
      track('app_open', { cold, daysSinceLastOpen });
      if (!cold) void flushUsageEvents();
    });
  }).current;

  // A layout effect: every layout effect in a commit runs before any passive one, so the uid is
  // bound before a child screen's first mount effect tracks (React runs child passive effects
  // before the parent's; expo-router's useFocusEffect and share_link_opened are passive).
  // No isomorphic guard for web's static rendering: React 19's server renderer makes
  // useLayoutEffect a silent no-op, same as useEffect.
  useLayoutEffect(() => {
    if (!authResolved) return;
    if (boundRef.current === null || boundRef.current.uid !== uid) {
      boundRef.current = { uid };
      bindUsageUser(uid);
      if (uid !== null) void deliverAppCheckFailures();
      flushPendingRef.current = true;
    }
  }, [uid, authResolved]);

  useEffect(() => {
    if (!authResolved) return;
    if (flushPendingRef.current) {
      flushPendingRef.current = false;
      void flushUsageEvents();
    }
    if (!coldOpenedRef.current) {
      coldOpenedRef.current = true;
      logOpen(true);
    }
  }, [uid, authResolved, logOpen]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const stopTimer = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const startTimer = () => {
      stopTimer();
      timer = setInterval(() => void flushUsageEvents(), USAGE_LIMITS.flushIntervalMs);
    };

    const onChange = (state: AppStateStatus) => {
      const now = Date.now();
      if (state === 'active') {
        startTimer();
        const away = backgroundedAtRef.current;
        backgroundedAtRef.current = null;
        // Only a return from background counts; inactive -> active (Control Center, Face ID) never does.
        if (
          away !== null &&
          resolvedRef.current &&
          shouldStartSession(away, now, USAGE_LIMITS.sessionGapMs)
        ) {
          logOpen(false);
        }
      } else if (state === 'background') {
        stopTimer();
        if (backgroundedAtRef.current !== null) return;
        backgroundedAtRef.current = now;
        if (sessionStartRef.current !== null) {
          track('app_background', {
            sessionSeconds: Math.max(0, Math.round((now - sessionStartRef.current) / 1000)),
          });
        }
        void flushUsageEvents();
      }
    };

    if (AppState.currentState === 'active') startTimer();
    const sub = AppState.addEventListener('change', onChange);
    return () => {
      sub.remove();
      stopTimer();
    };
  }, [logOpen]);
}
