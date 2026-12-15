import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  deliverAppCheckFailures,
  recordAppCheckFailure,
  type AppCheckFailure,
} from '@/services/appCheckFailures';
import { ACCOUNT_KEY_BASES } from '@/services/accountKeys';
import { bindUsageUser, resetUsageEventsForTests, track } from '@/services/usageEvents';

// accountKeys pulls in firebaseService, which cannot initialise under jest.
jest.mock('@/services/firebaseService', () => ({}));
jest.mock('@/services/usageEvents', () => ({
  ...jest.requireActual('@/services/usageEvents'),
  track: jest.fn(),
}));

const KEY = 'appcheck:failures';

function failure(i: number): AppCheckFailure {
  return { stage: 'exchange', code: `c${i}`, class: 'network', failedAt: 1000 + i };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 200; i++) await Promise.resolve();
}

async function storedFailures(): Promise<AppCheckFailure[]> {
  await settle();
  return JSON.parse((await AsyncStorage.getItem(KEY)) as string);
}

beforeEach(async () => {
  resetUsageEventsForTests();
  await AsyncStorage.clear();
  (track as jest.Mock).mockClear();
});

describe('App Check failure store', () => {
  it('tracks immediately when a uid is bound', async () => {
    bindUsageUser('u1');
    recordAppCheckFailure(failure(1));
    await settle();
    expect(track).toHaveBeenCalledWith('appcheck_token_failed', failure(1));
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it('stores when no uid is bound', async () => {
    bindUsageUser(null);
    recordAppCheckFailure(failure(1));
    recordAppCheckFailure(failure(2));
    expect(await storedFailures()).toHaveLength(2);
    expect(track).not.toHaveBeenCalled();
  });

  it('caps the store at 20, newest kept', async () => {
    bindUsageUser(null);
    for (let i = 1; i <= 25; i++) recordAppCheckFailure(failure(i));
    const list = await storedFailures();
    expect(list).toHaveLength(20);
    expect(list[0].failedAt).toBe(1006);
  });

  it('delivers on any bind', async () => {
    bindUsageUser(null);
    recordAppCheckFailure(failure(1));
    recordAppCheckFailure(failure(2));
    await settle();
    bindUsageUser('u2');
    await deliverAppCheckFailures();
    expect(track).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenCalledWith('appcheck_token_failed', failure(1));
    expect(track).toHaveBeenCalledWith('appcheck_token_failed', failure(2));
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it('deliver with no uid keeps the store', async () => {
    bindUsageUser(null);
    recordAppCheckFailure(failure(1));
    await settle();
    await deliverAppCheckFailures();
    expect(track).not.toHaveBeenCalled();
    expect(await storedFailures()).toEqual([failure(1)]);
  });

  it('corrupt store is dropped', async () => {
    await AsyncStorage.setItem(KEY, '{nope');
    bindUsageUser('u1');
    await expect(deliverAppCheckFailures()).resolves.toBeUndefined();
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it('deliver waits for a record still being written', async () => {
    bindUsageUser(null);
    recordAppCheckFailure(failure(1)); // deliberately not settled
    recordAppCheckFailure(failure(2));
    bindUsageUser('u2');
    await deliverAppCheckFailures();
    const tracked = (track as jest.Mock).mock.calls.map((c) => c[1].failedAt);
    expect(tracked).toEqual([1001, 1002]);
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it('a failure recorded while a deliver is in flight is not lost', async () => {
    bindUsageUser(null);
    recordAppCheckFailure(failure(1));
    await settle();
    // Hold the deliver's removal open so the record below lands while the deliver is mid-flight.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    (AsyncStorage.removeItem as jest.Mock).mockImplementationOnce(async () => {
      await gate;
      await AsyncStorage.multiRemove([KEY]);
    });
    bindUsageUser('u2');
    const delivering = deliverAppCheckFailures();
    await settle();
    bindUsageUser(null); // the uid goes away mid-delivery, so the next failure is stored
    recordAppCheckFailure(failure(2));
    await settle();
    release();
    await delivering;
    await settle();
    const after = await AsyncStorage.getItem(KEY);
    const tracked = (track as jest.Mock).mock.calls.map((c) => c[1].failedAt);
    const kept = after === null ? [] : (JSON.parse(after) as AppCheckFailure[]).map((f) => f.failedAt);
    expect([...tracked, ...kept].sort()).toEqual([1001, 1002]);
  });

  it('device keys survive account wipes', () => {
    for (const key of ['appcheck:attestKeyId', 'appcheck:attestArtifact', KEY]) {
      for (const base of ACCOUNT_KEY_BASES) {
        expect(key.startsWith(base)).toBe(false);
      }
    }
  });
});
