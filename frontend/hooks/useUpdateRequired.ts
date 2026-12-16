import Constants from 'expo-constants';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { fetchMinVersion } from '@/services/minVersion';
import { isUpdateRequired } from '@/utils/semver';

const RECHECK_MS = 24 * 60 * 60 * 1000;

/**
 * True when /config/app demands a newer build than this one. Reads once at
 * launch and again on foreground at most once per 24 h; fails open on any error.
 */
export function useUpdateRequired(): boolean {
  const [blocked, setBlocked] = useState(false);
  const lastCheck = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const current = Constants.expoConfig?.version ?? '';

    const check = (): void => {
      lastCheck.current = Date.now();
      fetchMinVersion()
        .then((min) => {
          if (!cancelled) setBlocked(isUpdateRequired(current, min));
        })
        .catch(() => undefined);
    };

    check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - lastCheck.current >= RECHECK_MS) check();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  return blocked;
}
