import { useEffect, useRef, useState } from 'react';

import { reduceMotionOnce } from '@/hooks/useReduceMotion';
import { BARS_DONE_MS, REDUCED_FADE_MS, ZOOM_MS } from '@/utils/launchAnimation';

export type LaunchPhase = 'pending' | 'bars' | 'hold' | 'ending' | 'done';

type Params = {
  ready: boolean;
  readReduceMotion?: () => Promise<boolean>;
};

/**
 * Drives the launch animation timeline. The ending starts at
 * max(bars done, ready) and never earlier; the phase only moves forward.
 */
export function useLaunchSequence({ ready, readReduceMotion = reduceMotionOnce }: Params): {
  phase: LaunchPhase;
  reduced: boolean | null;
} {
  const [phase, setPhase] = useState<LaunchPhase>('pending');
  const [reduced, setReduced] = useState<boolean | null>(null);
  const readerRef = useRef(readReduceMotion);

  useEffect(() => {
    let cancelled = false;
    readerRef.current().then(
      (value) => {
        if (cancelled) return;
        setReduced(value);
        setPhase(value ? 'hold' : 'bars');
      },
      () => {
        if (cancelled) return;
        setReduced(false);
        setPhase('bars');
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== 'bars') return;
    const id = setTimeout(() => setPhase('hold'), BARS_DONE_MS);
    return () => clearTimeout(id);
  }, [phase]);

  useEffect(() => {
    if (phase === 'hold' && ready) setPhase('ending');
  }, [phase, ready]);

  useEffect(() => {
    if (phase !== 'ending') return;
    const id = setTimeout(() => setPhase('done'), reduced ? REDUCED_FADE_MS : ZOOM_MS);
    return () => clearTimeout(id);
  }, [phase, reduced]);

  return { phase, reduced };
}
