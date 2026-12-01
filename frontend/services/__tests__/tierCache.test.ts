import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  effectiveTierDoc,
  readTierCache,
  tierSnapshotOf,
  writeTierCache,
} from '@/services/tierCache';
import { isTrialActive } from '@/utils/trialUtils';

const snap = {
  tier: 'pro',
  trialEndsAt: new Date('2026-12-01T00:00:00Z'),
  proSince: new Date('2026-02-01T00:00:00Z'),
  createdAt: new Date('2026-01-05T00:00:00Z'),
};

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('tierCache storage', () => {
  it('round-trips all four fields per uid', async () => {
    await writeTierCache('u1', snap);
    const got = await readTierCache('u1');
    expect(got!.tier).toBe('pro');
    expect(got!.trialEndsAt!.getTime()).toBe(snap.trialEndsAt.getTime());
    expect(got!.proSince!.getTime()).toBe(snap.proSince.getTime());
    expect(got!.createdAt!.getTime()).toBe(snap.createdAt.getTime());
    expect(await readTierCache('u2')).toBeNull();
  });

  it('stores under the namespaced key', async () => {
    await writeTierCache('key-uid', snap);
    expect(await AsyncStorage.getItem('cc.tierCache:key-uid')).not.toBeNull();
  });

  it('a corrupted value reads as null', async () => {
    await AsyncStorage.setItem('cc.tierCache:u1', '{nope');
    expect(await readTierCache('u1')).toBeNull();
  });

  it('skips a repeat write of an identical value', async () => {
    await writeTierCache('u3', snap);
    const setItem = AsyncStorage.setItem as jest.Mock;
    setItem.mockClear();
    await writeTierCache('u3', { ...snap });
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe('effectiveTierDoc', () => {
  const cached = (uid: string) => ({ uid, snap });

  it('a live doc for the current uid wins over the cache', () => {
    const r = effectiveTierDoc({
      uid: 'u1',
      liveDoc: { tier: 'free' },
      liveDocUid: 'u1',
      cached: cached('u1'),
    });
    expect(r!.tier).toBe('free');
  });

  it('no live doc: the same-uid cache is used', () => {
    expect(
      effectiveTierDoc({ uid: 'u1', liveDoc: null, liveDocUid: null, cached: cached('u1') }),
    ).toBe(snap);
  });

  it("another account's cache is ignored", () => {
    expect(
      effectiveTierDoc({ uid: 'uB', liveDoc: null, liveDocUid: null, cached: cached('uA') }),
    ).toBeNull();
  });

  it("a different account's live doc is never shown when there is no copy", () => {
    expect(
      effectiveTierDoc({ uid: 'uB', liveDoc: { tier: 'pro' }, liveDocUid: 'uA', cached: null }),
    ).toBeNull();
  });

  it('no uid falls back to the live doc', () => {
    expect(
      effectiveTierDoc({ uid: undefined, liveDoc: { tier: 'pro' }, liveDocUid: null, cached: null })!.tier,
    ).toBe('pro');
  });

  it('no uid and no live doc is null', () => {
    expect(
      effectiveTierDoc({ uid: undefined, liveDoc: null, liveDocUid: null, cached: null }),
    ).toBeNull();
  });

  it('a non-string tier becomes null', () => {
    expect(tierSnapshotOf({ tier: 5 }).tier).toBeNull();
  });

  it('an expired trial in the copy reads as ended', () => {
    const yesterday = new Date(Date.now() - 86400000);
    const r = effectiveTierDoc({
      uid: 'u1',
      liveDoc: null,
      liveDocUid: null,
      cached: { uid: 'u1', snap: { ...snap, tier: 'free', trialEndsAt: yesterday } },
    });
    expect(isTrialActive(r!.trialEndsAt)).toBe(false);
  });
});
