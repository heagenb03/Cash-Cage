// savedPlayersService imports firebaseService, which initializes a real
// Firebase app at import time; stub it as capCopy.test.ts does.
jest.mock('@/services/firebaseService', () => ({
  saveSavedPlayersToFirestore: jest.fn(() => Promise.resolve()),
  fetchSavedPlayersFromFirestore: jest.fn(() => Promise.resolve({ players: [], tombstones: {} })),
  isFirestoreOfflineError: jest.fn(() => false),
}));

import { FREE_SAVED_CAP } from '@/services/savedPlayersService';
import { paywallHeadline, paywallLabel, proTriggerId, PaywallTrigger } from '@/utils/paywallTrigger';
import { PRO_PLAYER_CAP } from '@/utils/tierLimits';

const stat: PaywallTrigger = { kind: 'stat', id: 'hotStreak', label: 'HOT STREAK' };

describe('paywallHeadline', () => {
  it('names a stat in sentence case', () => {
    expect(paywallHeadline(stat, 5)).toBe('Hot streak is Pro');
  });
  it('covers each non-stat trigger', () => {
    expect(paywallHeadline({ kind: 'history' }, 5)).toBe('See every past game');
    expect(paywallHeadline({ kind: 'savedCap' }, 5)).toBe(`Save more than ${FREE_SAVED_CAP} players`);
    expect(paywallHeadline({ kind: 'playerCap' }, 5)).toBe(`Up to ${PRO_PLAYER_CAP} players a game`);
    expect(paywallHeadline({ kind: 'export' }, 5)).toBe('Export your games');
    expect(paywallHeadline({ kind: 'bulk' }, 5)).toBe('Manage players in bulk');
  });
  it('uses the counted games for the general headline', () => {
    expect(paywallHeadline(undefined, 15)).toBe('Every stat from your 15 games');
    expect(paywallHeadline(undefined, 1)).toBe('Every stat from your 1 game');
    expect(paywallHeadline(undefined, 0)).toBe('Cash Cage Pro');
  });
});

describe('proTriggerId', () => {
  it('prefixes stat ids', () => {
    expect(proTriggerId(stat)).toBe('stat:hotStreak');
    expect(proTriggerId({ kind: 'stat', id: 'sheet.chart', label: 'CHART' })).toBe('stat:sheet.chart');
  });
  it('is general when undefined', () => {
    expect(proTriggerId(undefined)).toBe('general');
  });
  it('is the kind for other triggers', () => {
    for (const kind of ['history', 'savedCap', 'playerCap', 'export', 'bulk'] as const) {
      expect(proTriggerId({ kind })).toBe(kind);
    }
  });
});

describe('paywallLabel', () => {
  it('picks the label from lapsed and trialExpired', () => {
    expect(paywallLabel(false, false)).toBe('CASH CAGE PRO');
    expect(paywallLabel(false, true)).toBe('TRIAL ENDED');
    expect(paywallLabel(true, false)).toBe('PRO ENDED');
    expect(paywallLabel(true, true)).toBe('PRO ENDED');
  });
});
