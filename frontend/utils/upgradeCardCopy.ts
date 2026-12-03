import { FREE_HISTORY_LIMIT } from '@/utils/tierLimits';
import { getTrialLabel } from '@/utils/trialUtils';

export interface UpgradeCardCopy {
  label: string;
  headline: string;
  sub: string;
  a11yLabel: string;
}

const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`;

function build(
  label: string,
  spokenLabel: string,
  headline: string,
  sub: string,
): UpgradeCardCopy {
  return {
    label,
    headline,
    sub,
    a11yLabel: `${spokenLabel}, ${headline}, ${sub}`,
  };
}

export function freeUpgradeCopy(countedGames: number): UpgradeCardCopy {
  const headline =
    countedGames <= 0
      ? 'Every stat, every game'
      : `Every stat from your ${plural(countedGames, 'game')}`;
  return build(
    'CASH CAGE PRO',
    'Cash Cage Pro',
    headline,
    'Higher limits, records, streaks and CSV export',
  );
}

export function trialUpgradeCopy(trialDaysRemaining: number): UpgradeCardCopy {
  return build(
    'PRO TRIAL',
    'Pro trial',
    getTrialLabel(trialDaysRemaining),
    'Keep every stat and the higher limits',
  );
}

export function hiddenGamesCopy(hiddenCount: number): UpgradeCardCopy {
  return build(
    'CASH CAGE PRO',
    'Cash Cage Pro',
    `${plural(hiddenCount, 'older game')} hidden`,
    `Free shows your last ${FREE_HISTORY_LIMIT}. Pro shows every game.`,
  );
}
