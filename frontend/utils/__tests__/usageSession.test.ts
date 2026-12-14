import { daysBetween, shouldStartSession } from '../usageSession';

const MIN = 60_000;
const GAP = 30 * MIN;

describe('shouldStartSession', () => {
  it('starts when never backgrounded', () => {
    expect(shouldStartSession(null, 1_000_000, GAP)).toBe(true);
  });
  it('does not start after 29 minutes', () => {
    expect(shouldStartSession(0, 29 * MIN, GAP)).toBe(false);
  });
  it('starts at exactly 30 minutes', () => {
    expect(shouldStartSession(0, 30 * MIN, GAP)).toBe(true);
  });
});

describe('daysBetween', () => {
  const t = 1_700_000_000_000;
  it('is null without a last open', () => {
    expect(daysBetween(null, t)).toBeNull();
  });
  it('floors 47 hours to 1 day', () => {
    expect(daysBetween(t - 47 * 3_600_000, t)).toBe(1);
  });
  it('is 0 for the same instant', () => {
    expect(daysBetween(t, t)).toBe(0);
  });
  it('never goes negative on a clock that moved back', () => {
    expect(daysBetween(t + 5 * 86_400_000, t)).toBe(0);
  });
});
