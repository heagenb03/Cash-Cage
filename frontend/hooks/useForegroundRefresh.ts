import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { AppStateLike } from '@/hooks/useReviewOnOpen';

/** Time the app must spend in the background before a return re-fetches games. */
export const FOREGROUND_REFRESH_MIN_BACKGROUND_MS = 30_000;

/**
 * Calls `onRefresh` when the app returns to `active` after at least `minBackgroundMs` in the
 * `background` state. `inactive` (Control Center, notification shade, app switcher peek)
 * neither starts nor clears the clock. A return while disabled still uses up the clock.
 */
export function useForegroundRefresh(params: {
  enabled: boolean;
  onRefresh: () => void;
  minBackgroundMs?: number;
  appStateSource?: AppStateLike;
  now?: () => number;
}): void {
  const {
    enabled,
    onRefresh,
    minBackgroundMs = FOREGROUND_REFRESH_MIN_BACKGROUND_MS,
    appStateSource = AppState,
    now = Date.now,
  } = params;

  const enabledRef = useRef(enabled);
  const onRefreshRef = useRef(onRefresh);
  const minRef = useRef(minBackgroundMs);
  const nowRef = useRef(now);
  enabledRef.current = enabled;
  onRefreshRef.current = onRefresh;
  minRef.current = minBackgroundMs;
  nowRef.current = now;

  useEffect(() => {
    let backgroundedAt: number | null = null;
    const sub = appStateSource.addEventListener('change', state => {
      if (state === 'background') {
        backgroundedAt = nowRef.current();
      } else if (state === 'active' && backgroundedAt !== null) {
        const elapsed = nowRef.current() - backgroundedAt;
        backgroundedAt = null;
        if (enabledRef.current && elapsed >= minRef.current) onRefreshRef.current();
      }
    });
    // react-native-web returns no subscription when AppState is unavailable (web, jest).
    return () => sub?.remove();
  }, [appStateSource]);
}
