/**
 * App Store review prompt gates and triggers.
 *
 * Rules:
 * 1. The last-prompt date is written only when we actually ask.
 * 2. The pending value (completion time, ms) ties the 'open' trigger to a recent completed game.
 * 3. iOS only.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as StoreReview from 'expo-store-review';
import { AppState, Platform, Share } from 'react-native';

import type { Game } from '@/types/game';

export const REVIEW_KEYS = {
  lastPrompt: 'review_last_prompt_date',
  pending: 'review_pending',
} as const;

export const REVIEW_SHARE_DELAY_MS = 1000;
export const REVIEW_OPEN_DELAY_MS = 3000;
/** A completed game keeps the 'open' prompt eligible for this long. */
export const REVIEW_PENDING_MAX_AGE_MS = 7 * 86_400_000;

const DAY_MS = 86_400_000;
const MIN_COMPLETED_GAMES = 2;
const MIN_DAYS_SINCE_SIGNUP = 5;
const MIN_DAYS_BETWEEN_PROMPTS = 90;
const RECENT_ACTIVE_WINDOW_MS = 12 * 3_600_000;

export interface ReviewGateInput {
  completedGames: number;
  accountCreatedAt: Date | null;
  lastPromptAt: number | null;
  now: number;
}

export function shouldAskForReview(input: ReviewGateInput): boolean {
  const { completedGames, accountCreatedAt, lastPromptAt, now } = input;
  if (completedGames < MIN_COMPLETED_GAMES) return false;
  if (!accountCreatedAt) return false;
  if (now - accountCreatedAt.getTime() < MIN_DAYS_SINCE_SIGNUP * DAY_MS) return false;
  if (lastPromptAt !== null && now - lastPromptAt < MIN_DAYS_BETWEEN_PROMPTS * DAY_MS) {
    return false;
  }
  return true;
}

export function countCompletedGames(games: Game[]): number {
  return games.filter((g) => g.status === 'completed').length;
}

/**
 * True when an active game had activity (creation or a transaction) in the last 12 hours.
 * Assumes createdAt is a valid date (NaN would silently ignore transactions); the deserialisers guarantee a Date.
 */
export function hasRecentActiveGame(games: Game[], now: number): boolean {
  return games.some((g) => {
    if (g.status !== 'active') return false;
    let last = new Date(g.createdAt).getTime();
    for (const t of g.transactions) {
      const ts = new Date(t.timestamp).getTime();
      if (ts > last) last = ts;
    }
    return now - last < RECENT_ACTIVE_WINDOW_MS;
  });
}

export interface ReviewStorage {
  getItem(k: string): Promise<string | null>;
  setItem(k: string, v: string): Promise<void>;
  removeItem(k: string): Promise<void>;
}

export type ReviewTrigger = 'share' | 'open';

export interface ReviewDeps {
  platformOS: string;
  appState: () => string;
  storage: ReviewStorage;
  storeReview: { hasAction(): Promise<boolean>; requestReview(): Promise<void> };
  now: () => number;
  log: (msg: string) => void;
}

function defaultDeps(): ReviewDeps {
  return {
    platformOS: Platform.OS,
    appState: () => AppState.currentState,
    storage: AsyncStorage,
    storeReview: StoreReview,
    now: Date.now,
    log: __DEV__ ? console.log : () => {},
  };
}

/** Epoch ms of the last review prompt we requested, or null when none/unreadable. */
export async function getLastReviewPromptAt(
  storage: Pick<ReviewStorage, 'getItem'> = AsyncStorage,
): Promise<number | null> {
  try {
    const str = await storage.getItem(REVIEW_KEYS.lastPrompt);
    const parsed = str === null ? NaN : parseInt(str, 10);
    return Number.isNaN(parsed) ? null : parsed;
  } catch {
    return null;
  }
}

export async function markReviewPending(
  storage: ReviewStorage = AsyncStorage,
  now: () => number = Date.now,
): Promise<void> {
  try {
    await storage.setItem(REVIEW_KEYS.pending, String(now()));
  } catch {
    // best-effort
  }
}

export async function maybeAskForReview(
  trigger: ReviewTrigger,
  input: { completedGames: number; accountCreatedAt: Date | null },
  deps: Partial<ReviewDeps> = {},
): Promise<boolean> {
  const d: ReviewDeps = { ...defaultDeps(), ...deps };
  try {
    if (d.platformOS !== 'ios') return false;
    const now = d.now();
    if (trigger === 'open') {
      const pendingStr = await d.storage.getItem(REVIEW_KEYS.pending);
      const pendingAt = pendingStr === null ? NaN : Number(pendingStr);
      if (!Number.isFinite(pendingAt) || now - pendingAt > REVIEW_PENDING_MAX_AGE_MS) {
        return false;
      }
    }
    const lastStr = await d.storage.getItem(REVIEW_KEYS.lastPrompt);
    const parsed = lastStr === null ? NaN : parseInt(lastStr, 10);
    const ok = shouldAskForReview({
      completedGames: input.completedGames,
      accountCreatedAt: input.accountCreatedAt,
      lastPromptAt: Number.isNaN(parsed) ? null : parsed,
      now,
    });
    if (!ok) return false;
    if (!(await d.storeReview.hasAction())) return false;
    if (d.appState() !== 'active') return false;
    await d.storage.setItem(REVIEW_KEYS.lastPrompt, String(now));
    await d.storage.removeItem(REVIEW_KEYS.pending);
    d.log('[review] requesting (' + trigger + ')');
    await d.storeReview.requestReview();
    return true;
  } catch {
    return false;
  }
}

export function reviewAfterShare(
  action: string,
  input: { completedGames: number; accountCreatedAt: Date | null; fallbackShown: boolean },
  deps: Partial<ReviewDeps> = {},
): boolean {
  if (action !== Share.sharedAction || input.fallbackShown) return false;
  const { completedGames, accountCreatedAt } = input;
  setTimeout(() => {
    void maybeAskForReview('share', { completedGames, accountCreatedAt }, deps);
  }, REVIEW_SHARE_DELAY_MS);
  return true;
}
