import {
  BARS,
  BARS_DONE_MS,
  BOUNCE_MS,
  FALL_MS,
  isLaunchReady,
  LaunchReadyInput,
  logoScale,
} from '../launchAnimation';
import { resolveAuthRedirect } from '../authRedirect';

const base: LaunchReadyInput = {
  isLoading: false,
  hydrated: true,
  seg0: '(tabs)',
  hasUser: true,
  mustVerify: false,
  gamesLoading: false,
};

describe('isLaunchReady', () => {
  const cases: Array<[string, Partial<LaunchReadyInput>, boolean]> = [
    ['auth loading', { isLoading: true }, false],
    ['not hydrated', { hydrated: false }, false],
    ['no user on (auth)', { hasUser: false, seg0: '(auth)' }, true],
    ['no user on (tabs)', { hasUser: false, seg0: '(tabs)' }, false],
    ['must verify on verify-email', { mustVerify: true, seg0: 'verify-email' }, true],
    ['must verify on (auth)', { mustVerify: true, seg0: '(auth)' }, false],
    ['verified on (auth)', { seg0: '(auth)' }, false],
    ['verified on verify-email', { seg0: 'verify-email' }, false],
    ['verified, seg0 undefined', { seg0: undefined }, false],
    ['verified on (tabs)', { seg0: '(tabs)' }, true],
    ['verified on g', { seg0: 'g' }, true],
    ['verified on (tabs), games loading', { seg0: '(tabs)', gamesLoading: true }, false],
  ];
  it.each(cases)('%s', (_name, over, expected) => {
    expect(isLaunchReady({ ...base, ...over })).toBe(expected);
  });
});

describe('constants', () => {
  it('logoScale fits the logo width', () => {
    expect(logoScale()).toBeCloseTo(300 / 1512.83, 6);
  });
  it('BARS_DONE_MS matches the last bar landing plus two bounces', () => {
    expect(BARS_DONE_MS).toBe(220 + FALL_MS + 2 * BOUNCE_MS);
    expect(BARS.find((b) => b.key === 'mid')?.delayMs).toBe(220);
  });
});

describe('BARS geometry', () => {
  it('BARS_DONE_MS is 740', () => {
    expect(BARS_DONE_MS).toBe(740);
  });
  it('pins the bar rectangles literally', () => {
    const pick = (k: string) => {
      const b = BARS.find((x) => x.key === k)!;
      return [b.x, b.y, b.w, b.h, b.delayMs];
    };
    expect(pick('left')).toEqual([560.75, 1450.2, 82.83, 694.54, 0]);
    expect(pick('right')).toEqual([1279.99, 1450.2, 82.83, 694.54, 0]);
    expect(pick('mid')).toEqual([920.37, 996.43, 82.83, 1602.07, 220]);
  });
});

describe('isLaunchReady vs resolveAuthRedirect (drift guard)', () => {
  const segs = [undefined, '(auth)', 'verify-email', '(tabs)', 'g'];
  for (const seg0 of segs) {
    for (const hasUser of [true, false]) {
      for (const mustVerify of [true, false]) {
        // mustVerify without a user is impossible (it derives from the user).
        if (!hasUser && mustVerify) continue;
        // Deliberate divergence: with seg0 undefined (no route mounted yet) a
        // verified user has no redirect, but the stage must NOT be ready.
        if (seg0 === undefined && hasUser && !mustVerify) continue;
        it(`seg0=${String(seg0)} hasUser=${hasUser} mustVerify=${mustVerify}`, () => {
          const ready = isLaunchReady({
            isLoading: false,
            hydrated: true,
            seg0,
            hasUser,
            mustVerify,
            gamesLoading: false,
          });
          const settled =
            resolveAuthRedirect({ seg0, hasUser, mustVerify, pendingShareId: null }) === null;
          expect(ready).toBe(settled);
        });
      }
    }
  }

  it('verified user with no route mounted yet is not ready (deliberate divergence)', () => {
    expect(
      resolveAuthRedirect({ seg0: undefined, hasUser: true, mustVerify: false, pendingShareId: null }),
    ).toBeNull();
    expect(isLaunchReady({ ...base, seg0: undefined })).toBe(false);
  });
});
