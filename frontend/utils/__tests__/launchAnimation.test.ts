import {
  BARS,
  BARS_DONE_MS,
  BOUNCE_MS,
  FALL_MS,
  isLaunchReady,
  LaunchReadyInput,
  logoScale,
} from '../launchAnimation';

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
