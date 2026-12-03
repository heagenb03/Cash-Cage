import { shouldMarkSampleOpened } from '@/utils/sampleOpened';

describe('shouldMarkSampleOpened', () => {
  const doc = {};

  it('is true for a loaded doc of this uid without the field', () => {
    expect(shouldMarkSampleOpened('u1', 'u1', doc, new Set())).toBe(true);
  });

  it('is false when sampleOpenedAt is already set', () => {
    expect(shouldMarkSampleOpened('u1', 'u1', { sampleOpenedAt: new Date() }, new Set())).toBe(false);
  });

  it("is false when the doc belongs to another account", () => {
    expect(shouldMarkSampleOpened('u2', 'u1', doc, new Set())).toBe(false);
  });

  it('is false while the doc has not loaded', () => {
    expect(shouldMarkSampleOpened('u1', null, null, new Set())).toBe(false);
    expect(shouldMarkSampleOpened('u1', 'u1', null, new Set())).toBe(false);
  });

  it('is false when this uid was already marked this session', () => {
    expect(shouldMarkSampleOpened('u1', 'u1', doc, new Set(['u1']))).toBe(false);
  });

  it('is false with no uid', () => {
    expect(shouldMarkSampleOpened(null, null, doc, new Set())).toBe(false);
    expect(shouldMarkSampleOpened(null, 'u1', doc, new Set())).toBe(false);
  });
});
