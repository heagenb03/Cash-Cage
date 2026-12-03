import { FREE_SAVED_CAP } from '@/services/savedPlayersService';
import { sentenceCase, type StatId } from '@/utils/statGate';
import { PRO_PLAYER_CAP } from '@/utils/tierLimits';

/** What sent the user to the paywall. `undefined` means a general upsell. */
export type PaywallTrigger =
  | { kind: 'stat'; id: StatId; label: string }
  | { kind: 'history' }
  | { kind: 'savedCap' }
  | { kind: 'playerCap' }
  | { kind: 'export' }
  | { kind: 'bulk' };

/** Short headline for the paywall. `countedGames` only matters for the general case. */
export function paywallHeadline(trigger: PaywallTrigger | undefined, countedGames: number): string {
  if (!trigger) {
    if (countedGames <= 0) return 'Cash Cage Pro';
    return `Every stat from your ${countedGames} ${countedGames === 1 ? 'game' : 'games'}`;
  }
  switch (trigger.kind) {
    case 'stat':
      return `${sentenceCase(trigger.label)} is Pro`;
    case 'history':
      return 'See every past game';
    case 'savedCap':
      return `Save more than ${FREE_SAVED_CAP} players`;
    case 'playerCap':
      return `Up to ${PRO_PLAYER_CAP} players a game`;
    case 'export':
      return 'Export your games';
    case 'bulk':
      return 'Manage players in bulk';
  }
}

/** Analytics-style id for a trigger. */
export function proTriggerId(trigger: PaywallTrigger | undefined): string {
  if (!trigger) return 'general';
  return trigger.kind === 'stat' ? `stat:${trigger.id}` : trigger.kind;
}

/** Eyebrow label; a lapsed subscriber outranks an expired trial. */
export function paywallLabel(
  lapsed: boolean,
  trialExpired: boolean,
): 'CASH CAGE PRO' | 'TRIAL ENDED' | 'PRO ENDED' {
  if (lapsed) return 'PRO ENDED';
  return trialExpired ? 'TRIAL ENDED' : 'CASH CAGE PRO';
}
