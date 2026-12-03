import { Platform } from 'react-native';

import type { ReminderState } from '@/services/reminderPrefs';
import {
  nudgeBody,
  nudgeFireDate,
  reminderBody,
  type ReminderTime,
} from '@/utils/reminderSchedule';

type Permission = 'undetermined' | 'granted' | 'denied';
type Content = { title: string; body: string };

export interface NotifDeps {
  platformOS: string;
  getPermission(): Promise<Permission>;
  requestPermission(): Promise<'granted' | 'denied'>;
  cancelAll(): Promise<void>;
  scheduleWeekly(t: ReminderTime, c: Content): Promise<void>;
  scheduleAt(d: Date, c: Content): Promise<void>;
}

// Resolved lazily so constructing deps never touches the native module.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const notifications = (): typeof import('expo-notifications') => require('expo-notifications');

function mapPermission(
  res: import('expo-notifications').NotificationPermissionsStatus,
): Permission {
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
    if (state.reminderOn && state.reminderTime) {
      await d.scheduleWeekly(state.reminderTime, reminderBody(savedPlayerCount, state.variant));
      return;
    }
    if (state.nudgeOn) {
      const fire = nudgeFireDate(
        state.lastCompletionAt,
        state.reminderOn,
        state.reminderTime,
        now,
      );
      if (fire) await d.scheduleAt(fire, nudgeBody());
    }
  } catch (e) {
    console.warn('[reminders] rebuild failed', e);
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
