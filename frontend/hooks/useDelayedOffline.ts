import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

export const OFFLINE_BANNER_DELAY_MS = 4000;

/**
 * True only once `isOnline` has been false for `delayMs` continuously, counted
 * from the later of going offline and the last AppState change to 'active'
 * (a resume briefly reports offline while the connection re-establishes).
 * Goes false immediately when `isOnline` is true.
 */
export function useDelayedOffline(
  isOnline: boolean,
  delayMs: number = OFFLINE_BANNER_DELAY_MS,
): boolean {
  const [delayedOffline, setDelayedOffline] = useState(false);

  useEffect(() => {
    if (isOnline) {
      setDelayedOffline(false);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setDelayedOffline(true), delayMs);
    };

    start();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setDelayedOffline(false);
        start();
      }
    });

    return () => {
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, [isOnline, delayMs]);

  return delayedOffline;
}

/**
 * Identifies the current shown outage: increments the first time
 * `delayedOffline` turns true after `isOnline` was last true. A blip that
 * never reaches the banner delay does not change it, and neither does an
 * AppState resume (which re-runs the delay inside the same outage). Used to
 * reset the banner's dismissal only for a genuinely new outage.
 */
export function useOutageId(isOnline: boolean, delayedOffline: boolean): number {
  const [outageId, setOutageId] = useState(0);
  const counted = useRef(false);
  useEffect(() => {
    if (isOnline) {
      counted.current = false;
    } else if (delayedOffline && !counted.current) {
      counted.current = true;
      setOutageId((n) => n + 1);
    }
  }, [isOnline, delayedOffline]);
  return outageId;
}
