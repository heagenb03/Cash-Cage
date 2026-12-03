import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  LEFTOVER_DISMISSED_KEY,
  dismissLeftover,
  isLeftoverDismissed,
} from '@/services/leftoverDismissal';

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe('leftoverDismissal', () => {
  it('dismissing for A does not dismiss B', async () => {
    expect(await isLeftoverDismissed('A')).toBe(false);
    await dismissLeftover('A');
    expect(await isLeftoverDismissed('A')).toBe(true);
    expect(await isLeftoverDismissed('B')).toBe(false);
  });

  it('stores "1" under cc.leftoverDismissed:<uid>', async () => {
    expect(LEFTOVER_DISMISSED_KEY).toBe('cc.leftoverDismissed');
    await dismissLeftover('A');
    expect(await AsyncStorage.getItem('cc.leftoverDismissed:A')).toBe('1');
  });

  it('a rejecting getItem reads as not dismissed', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    expect(await isLeftoverDismissed('A')).toBe(false);
  });

  it('a rejecting setItem is swallowed', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    await expect(dismissLeftover('A')).resolves.toBeUndefined();
  });
});
