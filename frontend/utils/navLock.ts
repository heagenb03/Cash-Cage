import type { ComponentProps } from 'react';
import type { Stack } from 'expo-router';

/**
 * Module-level navigation lock. A fast double tap would otherwise fire two
 * router calls before the first navigation lands. The lock is taken by the
 * first call and freed by a stack transitionEnd (navLockScreenListeners,
 * passed to every Stack) or, failing that, by a 1000 ms fallback timer so a
 * no-op navigation can never wedge it. A transitionEnd only counts when a
 * transitionStart was seen since the lock was taken: otherwise a late end from
 * an earlier navigation (whose lock the fallback already freed) would free a
 * newer lock early. A state-change release is too early: it
 * fires at render, while the push animation still runs and queued taps arrive.
 *
 * Async work taken under the lock (withNavLockAsync: create a game, then push)
 * holds it with the longer NAV_LOCK_ASYNC_MAX_MS safety timer while the work runs,
 * and only starts the 1000 ms fallback once the work is done (armNavFallback), so a
 * slow create cannot let a second tap through.
 */
export const NAV_LOCK_FALLBACK_MS = 1000;
/** Longest the lock is held for async work that never finishes. */
export const NAV_LOCK_ASYNC_MAX_MS = 10_000;

let locked = false;
/** True once a transitionStart has been seen since the current acquire. */
let transitionStarted = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function clearTimer(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

export function tryAcquireNav(fallbackMs: number = NAV_LOCK_FALLBACK_MS): boolean {
  if (locked) return false;
  locked = true;
  transitionStarted = false;
  clearTimer();
  timer = setTimeout(releaseNav, fallbackMs);
  return true;
}

/** While locked, restart the fallback timer at NAV_LOCK_FALLBACK_MS. */
export function armNavFallback(): void {
  if (!locked) return;
  clearTimer();
  timer = setTimeout(releaseNav, NAV_LOCK_FALLBACK_MS);
}

export function releaseNav(): void {
  clearTimer();
  locked = false;
  transitionStarted = false;
}

export function isNavLocked(): boolean {
  return locked;
}

export function resetNavLockForTests(): void {
  releaseNav();
}

type StackScreenListeners = NonNullable<ComponentProps<typeof Stack>['screenListeners']>;

/**
 * Stable object for `<Stack screenListeners>`: frees the lock when a transition
 * that started under it ends. native-stack emits transitionStart (onWillAppear /
 * onWillDisappear) before transitionEnd (onAppear / onDisappear) for the same
 * navigation.
 */
export const navLockScreenListeners: StackScreenListeners = {
  transitionStart: () => {
    if (locked) transitionStarted = true;
  },
  transitionEnd: () => {
    if (locked && transitionStarted) releaseNav();
  },
};
