import { readPref, writePref } from '@/services/userPrefsService';
import type { ReminderPermission } from '@/services/reminderScheduler';
import type { ReminderTime } from '@/utils/reminderSchedule';

/** Per-account key base; stored as `cc.reminders:<uid>`. */
export const REMINDER_PREF_KEY = 'cc.reminders';

export interface ReminderState {
  reminderOn: boolean;
  reminderTime: ReminderTime | null;
  nudgeOn: boolean;
  lastCompletionAt: number | null;
  askPending: boolean;
  offersMade: number;
  completionsSinceOffer: number;
  offerClosed: boolean;
  variant: number;
}

export const DEFAULT_REMINDER_STATE: ReminderState = {
  reminderOn: false,
  reminderTime: null,
  nudgeOn: false,
  lastCompletionAt: null,
  askPending: false,
  offersMade: 0,
  completionsSinceOffer: 0,
  offerClosed: false,
  variant: 0,
};

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const inRange = (v: unknown, lo: number, hi: number): boolean => isInt(v) && v >= lo && v <= hi;

function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}

function int(v: unknown, d: number): number {
  return isInt(v) ? v : d;
}

function time(v: unknown): ReminderTime | null {
  if (typeof v !== 'object' || v === null) return null;
  const t = v as Record<string, unknown>;
  if (!inRange(t.weekday, 1, 7) || !inRange(t.hour, 0, 23) || !inRange(t.minute, 0, 59)) {
    return null;
  }
  return { weekday: t.weekday as number, hour: t.hour as number, minute: t.minute as number };
}

export async function loadReminderState(uid: string): Promise<ReminderState> {
  const raw = await readPref(REMINDER_PREF_KEY, uid);
  if (raw === null) return { ...DEFAULT_REMINDER_STATE };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_REMINDER_STATE };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ...DEFAULT_REMINDER_STATE };
  }
  const p = parsed as Record<string, unknown>;
  const d = DEFAULT_REMINDER_STATE;
  return {
    reminderOn: bool(p.reminderOn, d.reminderOn),
    reminderTime: time(p.reminderTime),
    nudgeOn: bool(p.nudgeOn, d.nudgeOn),
    lastCompletionAt:
      typeof p.lastCompletionAt === 'number' && Number.isFinite(p.lastCompletionAt)
        ? p.lastCompletionAt
        : null,
    askPending: bool(p.askPending, d.askPending),
    offersMade: int(p.offersMade, d.offersMade),
    completionsSinceOffer: int(p.completionsSinceOffer, d.completionsSinceOffer),
    offerClosed: bool(p.offerClosed, d.offerClosed),
    variant: int(p.variant, d.variant),
  };
}

export async function saveReminderState(uid: string, s: ReminderState): Promise<void> {
  await writePref(REMINDER_PREF_KEY, uid, JSON.stringify(s));
}

/** A game was completed: record it and decide whether the ask is now due. */
export function applyFirstCompletion(s: ReminderState, now: number): ReminderState {
  const next: ReminderState = { ...s, lastCompletionAt: now };
  if (s.offerClosed) return next;
  if (s.offersMade === 0) {
    next.askPending = true;
  } else if (s.offersMade === 1) {
    next.completionsSinceOffer = s.completionsSinceOffer + 1;
    next.askPending = s.askPending || next.completionsSinceOffer >= 3;
  }
  return next;
}

export function applyOfferResult(
  s: ReminderState,
  result: 'accepted' | 'notNow' | 'iosDenied',
  time: ReminderTime
): ReminderState {
  if (result === 'accepted') {
    return {
      ...s,
      reminderOn: true,
      reminderTime: time,
      nudgeOn: true,
      askPending: false,
      offersMade: s.offersMade + 1,
      offerClosed: true,
    };
  }
  if (result === 'iosDenied') {
    return { ...s, offerClosed: true, askPending: false };
  }
  const offersMade = s.offersMade + 1;
  return {
    ...s,
    askPending: false,
    offersMade,
    completionsSinceOffer: 0,
    offerClosed: s.offerClosed || offersMade >= 2,
  };
}

export function shouldShowAsk(
  s: ReminderState,
  permission: ReminderPermission
): boolean {
  return s.askPending && !s.offerClosed && permission === 'undetermined';
}
