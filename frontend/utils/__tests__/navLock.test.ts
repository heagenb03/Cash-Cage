import {
  NAV_LOCK_FALLBACK_MS,
  isNavLocked,
  navLockScreenListeners,
  releaseNav,
  resetNavLockForTests,
  tryAcquireNav,
} from '@/utils/navLock';

// The listeners are typed as the Stack's screenListeners; the lock ignores the event argument.
const listeners = navLockScreenListeners as {
  transitionStart: () => void;
  transitionEnd: () => void;
};

describe('navLock', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetNavLockForTests();
  });
  afterEach(() => {
    resetNavLockForTests();
    jest.useRealTimers();
  });

  it('second acquire fails while held', () => {
    expect(tryAcquireNav()).toBe(true);
    expect(tryAcquireNav()).toBe(false);
    expect(isNavLocked()).toBe(true);
  });

  it('release frees it', () => {
    tryAcquireNav();
    releaseNav();
    expect(tryAcquireNav()).toBe(true);
  });

  it('fallback timer releases a lock no state event clears', () => {
    expect(NAV_LOCK_FALLBACK_MS).toBe(1000);
    tryAcquireNav();
    jest.advanceTimersByTime(NAV_LOCK_FALLBACK_MS - 1);
    expect(isNavLocked()).toBe(true);
    jest.advanceTimersByTime(1);
    expect(isNavLocked()).toBe(false);
  });

  it('release clears the old fallback timer', () => {
    tryAcquireNav();
    releaseNav();
    tryAcquireNav();
    jest.advanceTimersByTime(NAV_LOCK_FALLBACK_MS - 1);
    expect(isNavLocked()).toBe(true);
  });

  it('transitionEnd listener releases the lock once a transition started', () => {
    tryAcquireNav();
    listeners.transitionStart();
    listeners.transitionEnd();
    expect(isNavLocked()).toBe(false);
  });

  it('transitionEnd with no transitionStart since acquire does not release', () => {
    tryAcquireNav();
    listeners.transitionEnd();
    expect(isNavLocked()).toBe(true);
    jest.advanceTimersByTime(NAV_LOCK_FALLBACK_MS);
    expect(isNavLocked()).toBe(false);
  });

  it('a transitionStart seen under lock A does not let a late end free lock B', () => {
    tryAcquireNav();
    listeners.transitionStart();
    listeners.transitionEnd();
    expect(isNavLocked()).toBe(false);
    tryAcquireNav();
    listeners.transitionEnd();
    expect(isNavLocked()).toBe(true);
  });

  it('a late end after the fallback freed lock A leaves a newer lock B held', () => {
    tryAcquireNav();
    listeners.transitionStart();
    jest.advanceTimersByTime(NAV_LOCK_FALLBACK_MS);
    expect(tryAcquireNav()).toBe(true);
    listeners.transitionEnd();
    expect(isNavLocked()).toBe(true);
  });

  it('lock stays held until the fallback delay elapses', () => {
    tryAcquireNav();
    jest.advanceTimersByTime(NAV_LOCK_FALLBACK_MS - 1);
    expect(isNavLocked()).toBe(true);
  });
});
