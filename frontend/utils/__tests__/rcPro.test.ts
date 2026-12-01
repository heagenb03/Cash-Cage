import { rcProFor, shouldCommitRc, tierKnownFor } from '../rcPro';

describe('rcProFor', () => {
  it('is false with no answer', () => {
    expect(rcProFor(null, 'A')).toBe(false);
  });
  it("is false for another account's answer", () => {
    expect(rcProFor({ uid: 'A', isPro: true }, 'B')).toBe(false);
  });
  it('is false when the answer says not Pro', () => {
    expect(rcProFor({ uid: 'A', isPro: false }, 'A')).toBe(false);
  });
  it('is false when signed out', () => {
    expect(rcProFor({ uid: 'A', isPro: true }, undefined)).toBe(false);
  });
  it('is true for the same account', () => {
    expect(rcProFor({ uid: 'A', isPro: true }, 'A')).toBe(true);
  });
});

describe('shouldCommitRc', () => {
  it('is false when the signed-in uid changed', () => {
    expect(shouldCommitRc('A', 'B', 'A')).toBe(false);
  });
  it('is false when the SDK is still on the previous account (failed logIn)', () => {
    expect(shouldCommitRc('B', 'B', 'A')).toBe(false);
  });
  it('is false when the SDK app user id is unknown', () => {
    expect(shouldCommitRc('A', 'A', null)).toBe(false);
  });
  it('is false when signed out', () => {
    expect(shouldCommitRc('A', undefined, 'A')).toBe(false);
  });
  it('is true when all three match', () => {
    expect(shouldCommitRc('A', 'A', 'A')).toBe(true);
  });
});

describe('tierKnownFor', () => {
  const base = {
    isPro: false,
    uid: 'A' as string | undefined,
    rcPro: { uid: 'A', isPro: false } as { uid: string; isPro: boolean } | null,
    userDocUid: null as string | null,
    cachedTierUid: undefined as string | undefined,
    userDocSettledUid: 'A' as string | null,
  };
  it('is false while RevenueCat has not answered, even if the doc settled', () => {
    expect(tierKnownFor({ ...base, rcPro: null })).toBe(false);
  });
  it('is false when the RevenueCat answer belongs to another uid', () => {
    expect(tierKnownFor({ ...base, rcPro: { uid: 'B', isPro: true } })).toBe(false);
  });
  it('is false when RevenueCat answered but no doc signal landed', () => {
    expect(tierKnownFor({ ...base, userDocSettledUid: null })).toBe(false);
  });
  it('is true once both sides answered (each doc signal)', () => {
    expect(tierKnownFor(base)).toBe(true);
    expect(tierKnownFor({ ...base, userDocSettledUid: null, userDocUid: 'A' })).toBe(true);
    expect(tierKnownFor({ ...base, userDocSettledUid: null, cachedTierUid: 'A' })).toBe(true);
  });
  it('is true when already Pro', () => {
    expect(tierKnownFor({ ...base, isPro: true, rcPro: null, userDocSettledUid: null })).toBe(true);
  });
  it('is false when signed out', () => {
    expect(tierKnownFor({ ...base, uid: undefined })).toBe(false);
  });
});
