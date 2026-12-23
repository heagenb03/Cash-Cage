import type { PaymentMethod } from '@/types/game';
import type { AppCheckFailure } from '@/services/appCheckFailures';

/** Event name -> props type (`undefined` when the event carries no props). */
export type UsageEventMap = {
  app_open: { cold: boolean; daysSinceLastOpen: number | null };
  app_background: { sessionSeconds: number };
  appcheck_token_failed: AppCheckFailure;
  signup_viewed: { method: 'email' | 'google' | 'apple' };
  signup_submitted: { method: 'email' | 'google' | 'apple' };
  signup_completed: { method: 'email' | 'google' | 'apple' };
  email_verified: undefined;
  how_it_works_viewed: undefined;
  sample_game_opened: undefined;
  sample_game_started: undefined;
  game_created: { source: 'home' | 'active' | 'sample' };
  player_added: { fromSaved: boolean };
  buyin_added: undefined;
  cashout_added: undefined;
  banker_mode_on: undefined;
  default_buyin_set: { where: 'game' | 'settings' };
  game_completed: { players: number; durationMinutes: number; reopened: boolean };
  summary_viewed: { readOnly: boolean };
  share_link_created: { published: boolean };
  pay_tapped: { method: PaymentMethod };
  game_reopened: undefined;
  share_link_opened: { signedIn: boolean };
  profile_viewed: undefined;
  leaderboard_sorted: { sort: string };
  pot_chart_viewed: undefined;
  link_past_games_used: undefined;
  player_stats_opened: undefined;
  player_net_chart_viewed: undefined;
  locked_stat_tapped: { which: string };
  played_game_viewed: undefined;
  activity_log_opened: { where: 'active' | 'summary' | 'played' | 'shared' };
  saved_players_viewed: undefined;
  saved_player_added: undefined;
  payment_method_saved: { method: PaymentMethod };
  export_games: undefined;
  currency_changed: undefined;
  account_linked: { provider: 'google' | 'apple' };
  paywall_shown: { trigger: string };
  paywall_purchased: { trigger: string };
  paywall_restored: { trigger: string };
  paywall_dismissed: { trigger: string };
};

export type UsageEventName = keyof UsageEventMap;

export interface UsageEvent {
  n: UsageEventName;
  t: number;
  p?: Record<string, string | number | boolean | null>;
}

export interface PendingBatch {
  batchId: string;
  events: UsageEvent[];
  /**
   * Client-only: sends started for this batch (counted and persisted before each send).
   * Absent on batches stored before it existed (counts as 0). Never written to Firestore.
   */
  attempts?: number;
}

export interface BatchMeta {
  installId: string;
  appVersion: string;
  profile: string;
  platform: 'ios' | 'android' | 'web';
  dev: boolean;
}

export const USAGE_LIMITS = {
  flushAt: 50,
  maxPerBatch: 200,
  queueCap: 500,
  persistDebounceMs: 5000,
  sendTimeoutMs: 15000,
  sessionGapMs: 1_800_000,
  preAuthTtlMs: 86_400_000,
  flushIntervalMs: 300_000,
} as const;

export const USAGE_QUEUE_KEY_BASE = 'cc.usageQueue';
export const USAGE_LAST_OPEN_KEY_BASE = 'cc.usageLastOpen';
