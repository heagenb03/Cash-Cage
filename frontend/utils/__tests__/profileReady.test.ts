import { profileGamesReady } from '@/utils/profileReady';

describe('profileGamesReady(gamesLoading, gameCount, remoteSettled, isOnline)', () => {
  it.each([
    // fresh device, merge pending: hold the profile
    [false, 0, false, true, false],
    // merge finished with nothing: show the empty state
    [false, 0, true, true, true],
    // offline: the merge cannot land, do not hold
    [false, 0, false, false, true],
    // local data shows at once
    [false, 3, false, true, true],
    // still reading local storage
    [true, 3, true, true, false],
    [true, 0, true, false, false],
  ])('(%s, %i, %s, %s) -> %s', (loading, count, settled, online, expected) => {
    expect(profileGamesReady(loading, count, settled, online)).toBe(expected);
  });
});
