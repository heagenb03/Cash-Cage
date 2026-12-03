import AsyncStorage from '@react-native-async-storage/async-storage';

export const LEFTOVER_DISMISSED_KEY = 'cc.leftoverDismissed';

const keyFor = (uid: string): string => `${LEFTOVER_DISMISSED_KEY}:${uid}`;

/** True once this account dismissed the "old games" line. A storage error reads as not dismissed. */
export async function isLeftoverDismissed(uid: string): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(keyFor(uid))) === '1';
  } catch (err) {
    console.warn('[leftover] dismissal read failed', err);
    return false;
  }
}

export async function dismissLeftover(uid: string): Promise<void> {
  try {
    await AsyncStorage.setItem(keyFor(uid), '1');
  } catch (err) {
    console.warn('[leftover] dismissal write failed', err);
  }
}
