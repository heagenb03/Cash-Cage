import { useCallback, useEffect, useRef } from 'react';

import { isNavLocked } from '@/utils/navLock';

/** How long a non-async handler holds the in-flight flag. */
export const SYNC_HOLD_MS = 500;

/** Key used for every call when no `key` option is given (one shared guard). */
const SHARED_KEY = '';

/**
 * Wraps a tap handler so repeat taps are ignored while it runs. The returned
 * function is stable across renders and always calls the latest handler.
 * In-flight ends when a returned promise settles, or SYNC_HOLD_MS after a
 * synchronous return. With `navigates`, calls are also dropped while the
 * navigation lock is held. With `key`, in-flight is tracked per key (e.g. one
 * per player row), so a pending call for one key does not drop another's.
 */
export function useSingleFlight<A extends unknown[]>(
  handler: (...args: A) => unknown,
  options?: { navigates?: boolean; key?: (...args: A) => string },
): (...args: A) => void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const navigatesRef = useRef(options?.navigates === true);
  navigatesRef.current = options?.navigates === true;
  const keyRef = useRef(options?.key);
  keyRef.current = options?.key;
  const inFlight = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(
    () => () => {
      timers.current.forEach((t) => clearTimeout(t));
      timers.current.clear();
      // An effect re-run (Fast Refresh, StrictMode) must not leave the hold set.
      inFlight.current.clear();
    },
    [],
  );

  return useCallback((...args: A): void => {
    const key = keyRef.current ? keyRef.current(...args) : SHARED_KEY;
    if (inFlight.current.has(key)) {
      console.log('[bug-811] single-flight drop', { key });
      return;
    }
    if (navigatesRef.current && isNavLocked()) return;
    inFlight.current.add(key);
    const release = (): void => {
      inFlight.current.delete(key);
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
      timers.current.set(
        key,
        setTimeout(() => {
          timers.current.delete(key);
          release();
        }, SYNC_HOLD_MS),
      );
    }
  }, []);
}
