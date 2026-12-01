import { rcProFor, shouldCommitRc } from '../rcPro';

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
