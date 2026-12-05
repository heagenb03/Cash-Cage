import { Platform } from 'react-native';

import type { ReminderState } from '@/services/reminderPrefs';
import {
  nudgeBody,
  nudgeFireDates,
  reminderBody,
  type ReminderTime,
} from '@/utils/reminderSchedule';

export type ReminderPermission = 'undetermined' | 'granted' | 'denied';
type Content = { title: string; body: string };

export interface NotifDeps {
  platformOS: string;
  getPermission(): Promise<ReminderPermission>;
  requestPermission(): Promise<'granted' | 'denied'>;
  cancelAll(): Promise<void>;
  scheduleWeekly(t: ReminderTime, c: Content): Promise<void>;
  scheduleAt(d: Date, c: Content): Promise<void>;
  /** Dev-only: logs what is scheduled after a rebuild or cancel. Never throws. */
  logScheduled?(): Promise<void>;
}

// Resolved lazily so constructing deps never touches the native module.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const notifications = (): typeof import('expo-notifications') => require('expo-notifications');

function mapPermission(
  res: import('expo-notifications').NotificationPermissionsStatus,
): ReminderPermission {
  const N = notifications();
  const iosStatus = res.ios?.status;
  if (
    res.status === 'granted' ||
    iosStatus === N.IosAuthorizationStatus?.PROVISIONAL ||
    iosStatus === N.IosAuthorizationStatus?.EPHEMERAL
  ) {
    return 'granted';
  }
  if (res.status === 'undetermined' && res.canAskAgain) return 'undetermined';
  return 'denied';
}

export function defaultNotifDeps(): NotifDeps {
  return {
    platformOS: Platform.OS,
    async getPermission() {
      return mapPermission(await notifications().getPermissionsAsync());
    },
    async requestPermission() {
      const res = await notifications().requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      });
      return mapPermission(res) === 'granted' ? 'granted' : 'denied';
    },
    async cancelAll() {
      await notifications().cancelAllScheduledNotificationsAsync();
    },
    async scheduleWeekly(t, c) {
      const N = notifications();
      await N.scheduleNotificationAsync({
        content: { title: c.title, body: c.body, interruptionLevel: 'active' },
        trigger: {
          type: N.SchedulableTriggerInputTypes.WEEKLY,
          weekday: t.weekday,
          hour: t.hour,
          minute: t.minute,
        },
      });
    },
    async logScheduled() {
      if (!__DEV__) return;
      try {
        const items = await notifications().getAllScheduledNotificationsAsync();
        const parts = items.map((it) => {
          const t = it.trigger as unknown as Record<string, unknown> | null;
          // iOS hands triggers back as `calendar` (fields in dateComponents) or `timeInterval`.
          const dc = (t?.dateComponents ?? null) as Record<string, number> | null;
          const pad = (n: unknown) => String(n).padStart(2, '0');
          const when =
            t && t.weekday !== undefined
              ? `${t.weekday}/${t.hour}:${pad(t.minute)}`
              : dc && dc.year !== undefined
                ? `${dc.year}-${pad(dc.month)}-${pad(dc.day)} ${pad(dc.hour)}:${pad(dc.minute)}`
              : dc && dc.weekday !== undefined
                ? `${dc.weekday}/${dc.hour}:${pad(dc.minute)}`
              : t && t.seconds !== undefined
                ? `+${t.seconds}s`
              : t && t.value !== undefined
                ? new Date(t.value as number).toISOString()
                : t && t.date !== undefined
                  ? new Date(t.date as number).toISOString()
                  : '?';
          return `${it.identifier} ${String(t?.type ?? 'unknown')} ${when} "${it.content.title}"`;
        });
        console.log(`[reminders] scheduled: ${parts.length ? parts.join(' | ') : 'none'}`);
      } catch {
        // dev logging only
      }
    },
    async scheduleAt(d, c) {
      const N = notifications();
      await N.scheduleNotificationAsync({
        content: { title: c.title, body: c.body, interruptionLevel: 'active' },
        trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: d },
      });
    },
  };
}

export async function cancelAllReminders(deps: Partial<NotifDeps> = {}): Promise<void> {
  const d = { ...defaultNotifDeps(), ...deps };
  await d.cancelAll();
  await logScheduledSafely(d);
}

async function logScheduledSafely(d: NotifDeps): Promise<void> {
  try {
    await d.logScheduled?.();
  } catch {
    // dev logging only
  }
}

export async function rebuildReminders(
  input: { uid: string; state: ReminderState; savedPlayerCount: number; now: number },
  deps: Partial<NotifDeps> = {},
): Promise<void> {
  const d = { ...defaultNotifDeps(), ...deps };
  const { state, savedPlayerCount, now } = input;
  try {
    await d.cancelAll();
    if (d.platformOS !== 'ios') return;
    if ((await d.getPermission()) !== 'granted') return;
    if (!state.notificationsOn) return;
    if (state.weeklyOn && state.reminderTimes.length > 0) {
      const body = reminderBody(savedPlayerCount, state.variant);
      for (const t of state.reminderTimes) {
        try {
          await d.scheduleWeekly(t, body);
        } catch (e) {
          console.warn('[reminders] scheduling one weekday failed', e);
        }
      }
      return;
    }
    if (!state.weeklyOn && !state.checkInOptOut) {
      const fires = nudgeFireDates(
        state.lastCompletionAt,
        false,
        state.reminderTimes[0] ?? null,
        now,
      );
      for (const { date, delayDays } of fires) {
        try {
          await d.scheduleAt(date, nudgeBody(delayDays));
        } catch (e) {
          console.warn('[reminders] scheduling one check-in failed', e);
        }
      }
    }
  } catch (e) {
    console.warn('[reminders] rebuild failed', e);
  } finally {
    await logScheduledSafely(d);
  }
}

export function configureNotificationHandler(): void {
  notifications().setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}
