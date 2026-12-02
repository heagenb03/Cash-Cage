import {
  FREE_STATS,
  isStatLocked,
  proStatMessage,
  statAccess,
  StatId,
} from '@/utils/statGate';
import { RECORD_ORDER } from '@/utils/tableStats';

const ALL_IDS: StatId[] = [
  ...RECORD_ORDER,
  'leaderboard',
  'account.chart',
  'sheet.summary',
  'sheet.averages',
  'sheet.streaks',
  'sheet.chart',
  'sheet.history',
];

describe('FREE_STATS', () => {
  it('is exactly the six free ids', () => {
    expect([...FREE_STATS].sort()).toEqual(
      [
        'biggestNight',
        'worstNight',
        'upMost',
        'leaderboard',
        'account.chart',
        'sheet.summary',
      ].sort(),
    );
  });
});

describe('statAccess', () => {
  it.each(ALL_IDS)('resolves %s for each plan state', (id) => {
    const free = FREE_STATS.has(id);
    expect(statAccess(id, true, false)).toBe('open');
    expect(statAccess(id, true, true)).toBe(free ? 'open' : 'tagged');
    expect(statAccess(id, false, false)).toBe(free ? 'open' : 'locked');
    expect(statAccess(id, false, true)).toBe(free ? 'open' : 'locked');
  });
});

describe('isStatLocked', () => {
  it('locks Pro stats for free users only', () => {
    expect(isStatLocked('hotStreak', false)).toBe(true);
    expect(isStatLocked('hotStreak', true)).toBe(false);
    expect(isStatLocked('biggestNight', false)).toBe(false);
  });
});

describe('proStatMessage', () => {
  it('uses sentence case', () => {
    expect(proStatMessage('HOT STREAK')).toBe('Hot streak is a Pro stat. Upgrade to see it.');
    expect(proStatMessage('AVG BUY-IN')).toBe('Avg buy-in is a Pro stat. Upgrade to see it.');
  });
});
