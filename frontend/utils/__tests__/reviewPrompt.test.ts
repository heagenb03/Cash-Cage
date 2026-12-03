import { Share } from 'react-native';

import type { Game } from '@/types/game';
import {
  REVIEW_KEYS,
  REVIEW_PENDING_MAX_AGE_MS,
  countCompletedGames,
  hasRecentActiveGame,
  markReviewPending,
  maybeAskForReview,
  reviewAfterShare,
  shouldAskForReview,
  type ReviewDeps,
} from '@/utils/reviewPrompt';

const NOW = Date.UTC(2026, 11, 3);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MIN = 60_000;
const PENDING_NOW = String(NOW - 1 * DAY);

function makeDeps(
  initial: Record<string, string> = {},
  overrides: Partial<ReviewDeps> = {},
) {
  const store: Record<string, string> = { ...initial };
  const requestReview = jest.fn(async () => {});
  const deps: ReviewDeps = {
    platformOS: 'ios',
    appState: () => 'active',
    storage: {
      getItem: async (k) => (k in store ? store[k] : null),
      setItem: async (k, v) => {
        store[k] = v;
      },
      removeItem: async (k) => {
        delete store[k];
      },
    },
    storeReview: { hasAction: async () => true, requestReview },
    now: () => NOW,
    log: () => {},
    ...overrides,
  };
  return { deps, store, requestReview };
}

function game(
  status: 'active' | 'completed',
  createdAt: number,
  txnTimes: number[] = [],
): Game {
  return {
    id: `g${createdAt}`,
    status,
    createdAt: new Date(createdAt),
    players: [],
    transactions: txnTimes.map((t, i) => ({
      id: `t${i}`,
      playerId: 'p',
      type: 'buyin',
      amount: 1,
      timestamp: new Date(t),
    })),
  } as unknown as Game;
}

describe('shouldAskForReview', () => {
  const base = {
    completedGames: 2,
    accountCreatedAt: new Date(NOW - 5 * DAY),
    lastPromptAt: null,
    now: NOW,
  };
  it('passes at exactly 2 games, 5 days, never prompted', () =>
    expect(shouldAskForReview(base)).toBe(true));
  it('fails with 1 completed game', () =>
    expect(shouldAskForReview({ ...base, completedGames: 1 })).toBe(false));
  it('fails at 4.9 days since signup', () =>
    expect(
      shouldAskForReview({ ...base, accountCreatedAt: new Date(NOW - 4.9 * DAY) }),
    ).toBe(false));
  it('fails when signup date is unknown', () =>
    expect(shouldAskForReview({ ...base, accountCreatedAt: null })).toBe(false));
  it('fails 89 days after the last prompt, passes at 90', () => {
    expect(shouldAskForReview({ ...base, lastPromptAt: NOW - 89 * DAY })).toBe(false);
    expect(shouldAskForReview({ ...base, lastPromptAt: NOW - 90 * DAY })).toBe(true);
  });
});

describe('countCompletedGames / hasRecentActiveGame', () => {
  it('counts completed games only', () => {
    const games = [
      game('completed', NOW - 3 * DAY),
      game('completed', NOW - 2 * DAY),
      game('active', NOW - HOUR),
    ];
    expect(countCompletedGames(games)).toBe(2);
  });
  it('is true for an active game with a transaction 20 minutes ago', () => {
    const g = game('active', NOW - 3 * DAY, [NOW - 20 * MIN]);
    expect(hasRecentActiveGame([g], NOW)).toBe(true);
  });
  it('is true for an active game created 1 hour ago with no transactions', () => {
    expect(hasRecentActiveGame([game('active', NOW - HOUR)], NOW)).toBe(true);
  });
  it('is false for an active game whose last activity is 13 hours ago', () => {
    const g = game('active', NOW - 3 * DAY, [NOW - 13 * HOUR]);
    expect(hasRecentActiveGame([g], NOW)).toBe(false);
  });
  it('is false when there are no active games', () => {
    expect(hasRecentActiveGame([game('completed', NOW - HOUR)], NOW)).toBe(false);
  });
});

describe('maybeAskForReview', () => {
  const input = { completedGames: 2, accountCreatedAt: new Date(NOW - 10 * DAY) };

  it('share: asks, writes the date as String(NOW), clears pending', async () => {
    const { deps, store, requestReview } = makeDeps({ [REVIEW_KEYS.pending]: PENDING_NOW });
    await expect(maybeAskForReview('share', input, deps)).resolves.toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
    expect(store[REVIEW_KEYS.lastPrompt]).toBe(String(NOW));
    expect(REVIEW_KEYS.pending in store).toBe(false);
  });
  it('share: asks without a pending flag', async () => {
    const { deps, requestReview } = makeDeps();
    await expect(maybeAskForReview('share', input, deps)).resolves.toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });
  it('open: does nothing without a pending flag', async () => {
    const { deps, store, requestReview } = makeDeps();
    await expect(maybeAskForReview('open', input, deps)).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
    expect(Object.keys(store)).toHaveLength(0);
  });
  it('open: asks when pending is recent, and clears it', async () => {
    const { deps, store, requestReview } = makeDeps({ [REVIEW_KEYS.pending]: PENDING_NOW });
    await expect(maybeAskForReview('open', input, deps)).resolves.toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
    expect(REVIEW_KEYS.pending in store).toBe(false);
  });
  it('open: asks when pending is 6 days old', async () => {
    const { deps, requestReview } = makeDeps({ [REVIEW_KEYS.pending]: String(NOW - 6 * DAY) });
    await expect(maybeAskForReview('open', input, deps)).resolves.toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });
  it('open: does not ask when pending is 8 days old, and keeps it', async () => {
    const stale = String(NOW - 8 * DAY);
    const { deps, store, requestReview } = makeDeps({ [REVIEW_KEYS.pending]: stale });
    expect(8 * DAY).toBeGreaterThan(REVIEW_PENDING_MAX_AGE_MS);
    await expect(maybeAskForReview('open', input, deps)).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
    expect(store[REVIEW_KEYS.pending]).toBe(stale);
  });
  it('open: does not ask when pending is unparseable', async () => {
    const { deps, requestReview } = makeDeps({ [REVIEW_KEYS.pending]: 'abc' });
    await expect(maybeAskForReview('open', input, deps)).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });
  it('does nothing when the app is not active, and keeps pending', async () => {
    const { deps, store, requestReview } = makeDeps(
      { [REVIEW_KEYS.pending]: PENDING_NOW },
      { appState: () => 'background' },
    );
    await expect(maybeAskForReview('open', input, deps)).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
    expect(REVIEW_KEYS.lastPrompt in store).toBe(false);
    expect(store[REVIEW_KEYS.pending]).toBe(PENDING_NOW);
  });
  it('does nothing on android', async () => {
    const { deps, requestReview } = makeDeps({}, { platformOS: 'android' });
    await expect(maybeAskForReview('share', input, deps)).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });
  it('does nothing when hasAction is false', async () => {
    const { deps, requestReview } = makeDeps(
      {},
      { storeReview: { hasAction: async () => false, requestReview: jest.fn() } },
    );
    await expect(maybeAskForReview('share', input, deps)).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });
  it('does nothing when signup date is unknown', async () => {
    const { deps, store, requestReview } = makeDeps();
    await expect(
      maybeAskForReview('share', { ...input, accountCreatedAt: null }, deps),
    ).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
    expect(Object.keys(store)).toHaveLength(0);
  });
  it('respects the 90-day gate from stored date', async () => {
    const { deps, requestReview } = makeDeps({
      [REVIEW_KEYS.lastPrompt]: String(NOW - 30 * DAY),
    });
    await expect(maybeAskForReview('share', input, deps)).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });
  it('resolves false when storage throws', async () => {
    const { deps, requestReview } = makeDeps();
    deps.storage = {
      ...deps.storage,
      getItem: async () => {
        throw new Error('boom');
      },
    };
    await expect(maybeAskForReview('share', input, deps)).resolves.toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });
});

it('markReviewPending writes the clock value', async () => {
  const { deps, store } = makeDeps();
  await markReviewPending(deps.storage, () => 12345);
  expect(store[REVIEW_KEYS.pending]).toBe('12345');
});

describe('reviewAfterShare', () => {
  const input = {
    completedGames: 2,
    accountCreatedAt: new Date(NOW - 10 * DAY),
    fallbackShown: false,
  };
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('sharedAction: asks once after 1000 ms', async () => {
    const { deps, requestReview } = makeDeps();
    expect(reviewAfterShare(Share.sharedAction, input, deps)).toBe(true);
    await jest.advanceTimersByTimeAsync(999);
    expect(requestReview).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });
  it('dismissedAction: schedules nothing', async () => {
    const { deps, requestReview } = makeDeps();
    expect(reviewAfterShare(Share.dismissedAction, input, deps)).toBe(false);
    await jest.advanceTimersByTimeAsync(5000);
    expect(requestReview).not.toHaveBeenCalled();
  });
  it('fallbackShown: schedules nothing', async () => {
    const { deps, requestReview } = makeDeps();
    expect(
      reviewAfterShare(Share.sharedAction, { ...input, fallbackShown: true }, deps),
    ).toBe(false);
    await jest.advanceTimersByTimeAsync(5000);
    expect(requestReview).not.toHaveBeenCalled();
  });
});
