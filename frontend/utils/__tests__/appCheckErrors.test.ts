import {
  APPCHECK_SIGNIN_MESSAGE,
  APPCHECK_UPDATE_MESSAGE,
  isAuthAppCheckError,
  isCallableAppCheckRefusal,
} from '@/utils/appCheckErrors';

describe('appCheckErrors', () => {
  it('exposes the exact copy', () => {
    expect(APPCHECK_SIGNIN_MESSAGE).toBe(
      "Couldn't verify this device. Check your connection and try again, or update Cash Cage.",
    );
    expect(APPCHECK_UPDATE_MESSAGE).toBe(
      "Couldn't verify this version of Cash Cage. Update it from the App Store and try again.",
    );
  });

  it('matches auth App Check codes', () => {
    expect(isAuthAppCheckError('auth/firebase-app-check-token-is-invalid')).toBe(true);
    expect(isAuthAppCheckError('auth/missing-app-check-token')).toBe(true);
    expect(isAuthAppCheckError('auth/network-request-failed')).toBe(false);
    expect(isAuthAppCheckError('functions/app-check')).toBe(false);
  });

  it('matches only the callable failed-precondition refusal', () => {
    expect(isCallableAppCheckRefusal({ code: 'functions/failed-precondition' })).toBe(true);
    expect(isCallableAppCheckRefusal({ code: 'functions/internal' })).toBe(false);
    expect(isCallableAppCheckRefusal(null)).toBe(false);
    expect(isCallableAppCheckRefusal(new Error('x'))).toBe(false);
  });
});
