import { useMemo } from 'react';
import { useRouter, type Href, type Router } from 'expo-router';

import { releaseNav, tryAcquireNav } from '@/utils/navLock';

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
    };
  }, [router]);
}
