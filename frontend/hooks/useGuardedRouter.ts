import { useMemo } from 'react';
import { useRouter, type Href, type Router } from 'expo-router';

import { releaseNav, tryAcquireNav } from '@/utils/navLock';

export type GuardedRouter = {
  push(href: Href): void;
  navigate(href: Href): void;
  replace(href: Href): void;
  back(): void;
  dismissAll(): void;
  /** Acquire the lock once and run several raw router calls under it. */
  withNavLock(fn: (router: Router) => void): void;
};

/**
 * Router whose calls are dropped while a previous navigation is still in
 * flight. Memoized on the raw router so it is safe in hook dependency lists.
 */
export function useGuardedRouter(): GuardedRouter {
  const router = useRouter();
  return useMemo(() => {
    const guard = (call: () => void): void => {
      if (!tryAcquireNav()) return;
      try {
        call();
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
