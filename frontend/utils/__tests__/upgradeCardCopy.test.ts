import {
  freeUpgradeCopy,
  hiddenGamesCopy,
  trialUpgradeCopy,
} from '@/utils/upgradeCardCopy';

describe('upgradeCardCopy', () => {
  it('free copy', () => {
    expect(freeUpgradeCopy(15)).toEqual({
      label: 'CASH CAGE PRO',
      headline: 'Every stat from your 15 games',
      sub: 'Higher limits, records, streaks and CSV export',
      a11yLabel:
        'Cash Cage Pro, Every stat from your 15 games, Higher limits, records, streaks and CSV export',
    });
    expect(freeUpgradeCopy(1).headline).toBe('Every stat from your 1 game');
    expect(freeUpgradeCopy(0).headline).toBe('Every stat, every game');
  });

  it('trial copy', () => {
    expect(trialUpgradeCopy(12)).toMatchObject({
      label: 'PRO TRIAL',
      headline: '12 days left',
      sub: 'Keep every stat and the higher limits',
    });
    expect(trialUpgradeCopy(1).headline).toBe('1 day left');
    expect(trialUpgradeCopy(12).a11yLabel).toBe(
      'Pro trial, 12 days left, Keep every stat and the higher limits',
    );
  });

  it('hidden games copy', () => {
    expect(hiddenGamesCopy(5)).toMatchObject({
      label: 'CASH CAGE PRO',
      headline: '5 older games hidden',
      sub: 'Free shows your last 10. Pro shows every game.',
    });
    expect(hiddenGamesCopy(1).headline).toBe('1 older game hidden');
  });
});
