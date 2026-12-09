/**
 * Pure schedule rules for game-night reminders and the lapsed-host nudge.
 * No I/O: callers pass in games and the current time.
 */
import type { Game } from '@/types/game';

/** weekday is 1-7 with 1 = Sunday (expo-notifications calendar convention). */
export type ReminderTime = { weekday: number; hour: number; minute: number };

/** Check-ins after the last game: 2, 4 and 8 weeks. Nothing after the last one. */
export const NUDGE_DELAYS_DAYS = [14, 28, 56] as const;
export const NEWEST_FEATURE_LINE = 'New: stats for your regulars.';

const RECENT_GAMES = 8;
const LEAD_MINUTES = 120;
const MIN_HOUR = 9;
const MAX_HOUR = 21;
const DEFAULT_TIME: ReminderTime = { weekday: 6, hour: 18, minute: 0 };
const DEFAULT_NUDGE_HOUR = 18;

/** createdAt is a Date in the type but may arrive as an ISO string or number. */
function startOf(game: Game): Date | null {
  const d = new Date(game.createdAt as unknown as Date | string | number);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Coerces a Date / ISO string / ms number to epoch ms; null when missing or invalid. */
export function toMs(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const ms = v instanceof Date ? v.getTime() : new Date(v as string | number).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * When a game ended, in ms: its last activity, the latest of `createdAt`, every
 * transaction timestamp and every player's `completedAt`. A game has no completion
 * time of its own, and a night that starts at 8 PM ends hours later. Null when none
 * of them is a valid date.
 */
export function completionMs(game: Game): number | null {
  let best = toMs(game.createdAt);
  const consider = (v: unknown) => {
    const ms = toMs(v);
    if (ms !== null && (best === null || ms > best)) best = ms;
  };
  for (const t of game.transactions ?? []) consider(t?.timestamp);
  for (const p of game.players ?? []) consider(p?.completedAt);
  return best;
}

/** Newest completion time (see completionMs) among completed games; null when there is none. */
export function latestCompletionMs(games: Game[]): number | null {
  let best: number | null = null;
  for (const g of games) {
    if (g.status !== 'completed') continue;
    const ms = completionMs(g);
    if (ms !== null && (best === null || ms > best)) best = ms;
  }
  return best;
}

/** Weekday names, index 0 = Sunday (so index = weekday - 1 for ReminderTime). */
export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

/** 24h hour as `6:00 PM`. */
export function formatReminderHour(hour: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${hour < 12 ? 'AM' : 'PM'}`;
}

function isValidTime(t: unknown): t is ReminderTime {
  if (typeof t !== 'object' || t === null) return false;
  const { weekday, hour, minute } = t as Record<string, unknown>;
  return (
    Number.isInteger(weekday) && (weekday as number) >= 1 && (weekday as number) <= 7 &&
    Number.isInteger(hour) && (hour as number) >= 0 && (hour as number) <= 23 &&
    Number.isInteger(minute) && (minute as number) >= 0 && (minute as number) <= 59
  );
}

/** Drops invalid entries, keeps the first per weekday, sorts by weekday; non-array gives []. */
export function normalizeReminderTimes(v: unknown): ReminderTime[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<number>();
  const out: ReminderTime[] = [];
  for (const t of v) {
    if (!isValidTime(t) || seen.has(t.weekday)) continue;
    seen.add(t.weekday);
    out.push({ weekday: t.weekday, hour: t.hour, minute: t.minute });
  }
  return out.sort((a, b) => a.weekday - b.weekday);
}

/** Adds the weekday at the shared hour, or removes it. The last day cannot be removed. */
export function toggleReminderDay(
  times: ReminderTime[],
  weekday: number,
  fallbackHour: number,
): ReminderTime[] {
  if (times.some((t) => t.weekday === weekday)) {
    return times.length <= 1 ? times : times.filter((t) => t.weekday !== weekday);
  }
  const hour = times[0]?.hour ?? fallbackHour;
  return [...times, { weekday, hour, minute: 0 }].sort((a, b) => a.weekday - b.weekday);
}

/** Moves every picked day to one shared hour. */
export function setReminderHour(times: ReminderTime[], hour: number): ReminderTime[] {
  return times.map((t) => ({ ...t, hour, minute: 0 }));
}

/** `Fridays at 6:00 PM`, `Fri, Sat · 6:00 PM`, `Every day · 6:00 PM`; '' when empty. */
export function formatReminderSummary(times: ReminderTime[]): string {
  if (times.length === 0) return '';
  const hour = formatReminderHour(times[0].hour);
  if (times.length === 1) return `${WEEKDAY_NAMES[(times[0].weekday - 1 + 7) % 7]}s at ${hour}`;
  if (times.length === 7) return `Every day · ${hour}`;
  const days = [...times]
    .sort((a, b) => a.weekday - b.weekday)
    .map((t) => WEEKDAY_NAMES[(t.weekday - 1 + 7) % 7].slice(0, 3));
  return `${days.join(', ')} · ${hour}`;
}

/** Median; for an even count, the average of the two middle values. */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Suggest a weekly reminder slot from the 8 newest completed games: most common
 * local weekday (ties go to the most recent game), at the median start time
 * minus 2h, floored to the hour and clamped to 09:00-21:00.
 */
export function suggestReminderTime(games: Game[]): ReminderTime {
  const starts = games
    .filter((g) => g.status === 'completed')
    .map(startOf)
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())
    .slice(0, RECENT_GAMES);

  if (starts.length === 0) return { ...DEFAULT_TIME };

  const counts = new Map<number, { count: number; latest: number }>();
  for (const d of starts) {
    const day = d.getDay();
    const cur = counts.get(day);
    counts.set(day, {
      count: (cur?.count ?? 0) + 1,
      latest: Math.max(cur?.latest ?? 0, d.getTime()),
    });
  }
  let bestDay = -1;
  let best = { count: 0, latest: 0 };
  for (const [day, v] of counts) {
    if (v.count > best.count || (v.count === best.count && v.latest > best.latest)) {
      bestDay = day;
      best = v;
    }
  }

  const medianStart = median(starts.map((d) => d.getHours() * 60 + d.getMinutes()));
  const hour = Math.min(MAX_HOUR, Math.max(MIN_HOUR, Math.floor((medianStart - LEAD_MINUTES) / 60)));
  return { weekday: bestDay + 1, hour, minute: 0 };
}

/** When to fire each check-in; entries already in the past are dropped. */
export function nudgeFireDates(
  lastCompletionAt: number | null,
  reminderOn: boolean,
  reminderTime: ReminderTime | null,
  now: number,
): { date: Date; delayDays: number }[] {
  if (reminderOn || lastCompletionAt === null) return [];
  const last = new Date(lastCompletionAt);
  if (Number.isNaN(last.getTime())) return [];
  const out: { date: Date; delayDays: number }[] = [];
  for (const delayDays of NUDGE_DELAYS_DAYS) {
    const date = new Date(
      last.getFullYear(),
      last.getMonth(),
      last.getDate() + delayDays,
      reminderTime?.hour ?? DEFAULT_NUDGE_HOUR,
      reminderTime?.minute ?? 0,
    );
    if (date.getTime() > now) out.push({ date, delayDays });
  }
  return out;
}

const MANY_BODIES = [
  (n: number) => `Your ${n} regulars are saved. Tap to start.`,
  (n: number) => `${n} regulars ready when you are.`,
  (n: number) => `Buy-ins, cash-outs, settled. Your ${n} regulars are saved.`,
];
const FEW_BODIES = [
  "Your table's ready in Cash Cage.",
  "Tap to start tonight's game.",
  'Buy-ins, cash-outs, settled in one tap.',
];

export function reminderBody(
  savedPlayerCount: number,
  variant: number,
): { title: string; body: string } {
  const i = ((Math.trunc(variant) % 3) + 3) % 3;
  const body = savedPlayerCount >= 2 ? MANY_BODIES[i](savedPlayerCount) : FEW_BODIES[i];
  return { title: 'Game night?', body };
}

function nudgeSpan(delayDays: number): string {
  if (delayDays === 14) return '2 weeks';
  if (delayDays === 28) return '4 weeks';
  if (delayDays === 56) return '2 months';
  return 'a few weeks';
}

export function nudgeBody(delayDays: number): { title: string; body: string } {
  return {
    title: 'Been a while',
    body: `It's been ${nudgeSpan(delayDays)} since your last game. ${NEWEST_FEATURE_LINE}`,
  };
}
