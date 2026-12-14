import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';

import type { UsageEventMap, UsageEventName } from '@/constants/usageEvents';
import { track } from '@/services/usageEvents';

type ScreenProps<N extends UsageEventName> = UsageEventMap[N] extends undefined
  ? []
  : [UsageEventMap[N]];

/**
 * Logs one usage event each time the screen gains focus. Props are read at focus time, so a
 * changing props object does not re-fire it. Same signature as `track`, so the catalog checks them.
 */
export function useTrackScreen<N extends UsageEventName>(name: N, ...props: ScreenProps<N>): void {
  const propsRef = useRef(props);
  propsRef.current = props;

  useFocusEffect(
    useCallback(() => {
      (track as (n: UsageEventName, ...p: unknown[]) => void)(name, ...propsRef.current);
    }, [name]),
  );
}
