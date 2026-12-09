import { useMemo } from 'react';
import { useRouter, type Href, type Router } from 'expo-router';

import { armNavFallback, NAV_LOCK_ASYNC_MAX_MS, releaseNav, tryAcquireNav } from '@/utils/navLock';

export type GuardedRouter = {
  push(href: Href): boolean;
  navigate(href: Href): boolean;
  replace(href: Href): boolean;
  back(): boolean;
  dismissAll(): boolean;
  /**
   * Acquire the lock once and run several raw router calls under it.
   * Every method returns false when dropped by the lock, true when it ran.
   */
  withNavLock(fn: (router: Router) => void): boolean;
  /**
   * Like withNavLock, but the lock is taken BEFORE awaiting `fn`, so a tap
   * during the await is dropped instead of orphaning the work `fn` started
   * (e.g. a created game that is never opened). Resolves false without calling
   * `fn` when the lock is held. Releases and rethrows if `fn` rejects;
   * otherwise release is left to transitionEnd / the fallback timer. While `fn`
   * runs the lock is held for up to NAV_LOCK_ASYNC_MAX_MS; the 1000 ms fallback
   * starts when `fn` resolves.
   */
  withNavLockAsync(fn: (router: Router) => Promise<void>): Promise<boolean>;
};

/**
 * Router whose calls are dropped while a previous navigation is still in
 * flight. Memoized on the raw router so it is safe in hook dependency lists.
 */
export function useGuardedRouter(): GuardedRouter {
  const router = useRouter();
  return useMemo(() => {
    const guard = (call: () => void): boolean => {
      if (!tryAcquireNav()) return false;
      try {
        call();
        return true;
      } catch (e) {
        releaseNav();
        throw e;
      }
    };
    return {
      push: (href) => guard(() => router.push(href)),
      navigate: (href) => guard(() => router.navigate(href)),
      replace: (href) => guard(() => router.replace(href)),
      back: () => guard(() => router.back()),
      dismissAll: () => guard(() => router.dismissAll()),
      withNavLock: (fn) => guard(() => fn(router)),
      withNavLockAsync: async (fn) => {
        if (!tryAcquireNav(NAV_LOCK_ASYNC_MAX_MS)) return false;
        try {
          await fn(router);
          armNavFallback();
          return true;
        } catch (e) {
          releaseNav();
          throw e;
        }
      },
    };
  }, [router]);
}
