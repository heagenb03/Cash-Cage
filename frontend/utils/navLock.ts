import type { ComponentProps } from 'react';
import type { Stack } from 'expo-router';

/**
 * Module-level navigation lock. A fast double tap would otherwise fire two
 * router calls before the first navigation lands. The lock is taken by the
 * first call and freed by the next stack transitionEnd (navLockScreenListeners,
 * passed to every Stack) or, failing that, by a 1000 ms fallback timer so a
 * no-op navigation can never wedge it. A state-change release is too early: it
 * fires at render, while the push animation still runs and queued taps arrive.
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

type StackScreenListeners = NonNullable<ComponentProps<typeof Stack>['screenListeners']>;

/** Stable object for `<Stack screenListeners>`: frees the lock when a transition ends. */
export const navLockScreenListeners: StackScreenListeners = {
  transitionEnd: () => releaseNav(),
};
