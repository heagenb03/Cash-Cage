import { compareVersions, isUpdateRequired } from '@/utils/semver';

describe('compareVersions', () => {
  it('compares equal and ordered versions', () => {
    expect(compareVersions('2.1.1', '2.1.1')).toBe(0);
    expect(compareVersions('2.1.10', '2.1.9')).toBeGreaterThan(0);
    expect(compareVersions('2.1.0', '2.1.1')).toBeLessThan(0);
    expect(compareVersions('2.1', '2.1.0')).toBe(0);
    expect(compareVersions('3', '2.9.9')).toBeGreaterThan(0);
  });

  it('returns null when either side is malformed', () => {
    expect(compareVersions('abc', '2.1.1')).toBeNull();
    expect(compareVersions('2.1.1', '')).toBeNull();
    expect(compareVersions('2.1.1.1', '2.1.1')).toBeNull();
    expect(compareVersions('2.1.1-beta', '2.1.1')).toBeNull();
  });
});

describe('isUpdateRequired', () => {
  it('is true only when current is below a valid min', () => {
    expect(isUpdateRequired('2.1.1', '2.1.2')).toBe(true);
    expect(isUpdateRequired('2.1.1', '2.1.1')).toBe(false);
    expect(isUpdateRequired('2.2.0', '2.1.9')).toBe(false);
  });

  it('fails open on missing or malformed values', () => {
    expect(isUpdateRequired('2.1.1', null)).toBe(false);
    expect(isUpdateRequired('2.1.1', 'x')).toBe(false);
    expect(isUpdateRequired('unknown', '2.1.2')).toBe(false);
    expect(isUpdateRequired('', '2.1.2')).toBe(false);
  });
});
