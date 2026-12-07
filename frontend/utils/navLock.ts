/**
 * Module-level navigation lock. A fast double tap would otherwise fire two
 * router calls before the first navigation lands. The lock is taken by the
 * first call and freed by a navigation state change (NavLockReleaser) or,
 * failing that, by a fallback timer so a no-op navigation can never wedge it.
 */
export const NAV_LOCK_FALLBACK_MS = 1000;

let locked = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function clearTimer(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

export function tryAcquireNav(): boolean {
  if (locked) return false;
  locked = true;
  clearTimer();
  timer = setTimeout(releaseNav, NAV_LOCK_FALLBACK_MS);
  return true;
}

export function releaseNav(): void {
  clearTimer();
  locked = false;
}

export function isNavLocked(): boolean {
  return locked;
}

export function resetNavLockForTests(): void {
  releaseNav();
}
