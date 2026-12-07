import { useCallback, useEffect, useRef } from 'react';

import { isNavLocked } from '@/utils/navLock';

/** How long a non-async handler holds the in-flight flag. */
export const SYNC_HOLD_MS = 500;

/**
 * Wraps a tap handler so repeat taps are ignored while it runs. The returned
 * function is stable across renders and always calls the latest handler.
 * In-flight ends when a returned promise settles, or SYNC_HOLD_MS after a
 * synchronous return. With `navigates`, calls are also dropped while the
 * navigation lock is held.
 */
export function useSingleFlight<A extends unknown[]>(
  handler: (...args: A) => unknown,
  options?: { navigates?: boolean },
): (...args: A) => void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const navigatesRef = useRef(options?.navigates === true);
  navigatesRef.current = options?.navigates === true;
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      // An effect re-run (Fast Refresh, StrictMode) must not leave the hold set.
      inFlight.current = false;
    },
    [],
  );

  return useCallback((...args: A): void => {
    if (inFlight.current) return;
    if (navigatesRef.current && isNavLocked()) return;
    inFlight.current = true;
    const release = (): void => {
      inFlight.current = false;
    };
    let result: unknown;
    try {
      result = handlerRef.current(...args);
    } catch (e) {
      release();
      throw e;
    }
    const then = (result as { then?: unknown } | null | undefined)?.then;
    if (typeof then === 'function') {
      (result as PromiseLike<unknown>).then(release, (e: unknown) => {
        release();
        // Keep the derived promise rejected so the error surfaces as before.
        throw e;
      });
    } else {
      timer.current = setTimeout(() => {
        timer.current = null;
        release();
      }, SYNC_HOLD_MS);
    }
  }, []);
}
