import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Switch, TouchableOpacity } from 'react-native';

import NotificationsBlockedModal from '@/components/settings/NotificationsBlockedModal';
import ReminderTimePicker from '@/components/ReminderTimePicker';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { updateReminderState } from '@/hooks/useReminderSync';
import { loadReminderState, type ReminderState } from '@/services/reminderPrefs';
import {
  defaultNotifDeps,
  type NotifDeps,
  type ReminderPermission,
} from '@/services/reminderScheduler';
import type { Game } from '@/types/game';
import {
  formatReminderSummary,
  suggestReminderTime,
  type ReminderTime,
} from '@/utils/reminderSchedule';

const CHECK_IN_CAPTION = "If it's been 2 weeks since your last game, we'll send a reminder with what's new, and again at 4 and 8 weeks.";

interface Props {
  uid: string;
  games: Game[];
  deps?: Partial<NotifDeps>;
}

/** Settings > Notifications rows (iOS only). All state changes go through updateReminderState. */
export default function NotificationSettings({ uid, games, deps }: Props) {
  const merged = React.useMemo<NotifDeps>(() => ({ ...defaultNotifDeps(), ...deps }), [deps]);
  const [state, setState] = useState<ReminderState | null>(null);
  const [perm, setPerm] = useState<ReminderPermission>('undetermined');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const reloadId = useRef(0);
  const gamesRef = useRef(games);
  gamesRef.current = games;
  const mergedRef = useRef(merged);
  mergedRef.current = merged;

  const reload = useCallback(async () => {
    const id = ++reloadId.current;
    try {
      const [s, p] = await Promise.all([loadReminderState(uid), mergedRef.current.getPermission()]);
      if (id !== reloadId.current) return;
      setState(s);
      setPerm(p);
    } catch (e) {
      console.warn('[reminders] settings reload failed', e);
    }
  }, [uid]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void reload();
    });
    return () => sub.remove();
  }, [reload]);

  useEffect(
    () => () => {
      reloadId.current += 1; // drop in-flight reloads after unmount
    },
    [],
  );

  if (merged.platformOS !== 'ios') return null;

  const apply = async (
    transform: (s: ReminderState) => ReminderState,
    opts: { reloadAfter: boolean } = { reloadAfter: true },
  ) => {
    await updateReminderState(uid, gamesRef.current, transform, { deps });
    if (opts.reloadAfter) await reload();
  };

  const onMasterSwitch = async (on: boolean) => {
    if (!on) {
      await apply((s) => ({ ...s, notificationsOn: false }));
      return;
    }
    if (perm === 'denied') {
      setBlockedOpen(true);
      return;
    }
    if (perm === 'granted') {
      await apply((s) => ({ ...s, notificationsOn: true, checkInOptOut: false }));
      return;
    }
    let res: 'granted' | 'denied';
    try {
      res = await merged.requestPermission();
    } catch (e) {
      // Not the user's "Don't Allow": save nothing and leave the switch off.
      console.warn('[reminders] permission request failed', e);
      return;
    }
    if (res !== 'granted') {
      setPerm('denied');
      return;
    }
    setPerm('granted');
    await apply((s) => ({
      ...s,
      notificationsOn: true,
      checkInOptOut: false,
      weeklyOn: true,
      reminderTimes:
        s.reminderTimes.length > 0 ? s.reminderTimes : [suggestReminderTime(gamesRef.current)],
    }));
  };

  const onWeeklySwitch = async (on: boolean) => {
    await apply((s) => ({
      ...s,
      weeklyOn: on,
      reminderTimes:
        on && s.reminderTimes.length === 0 ? [suggestReminderTime(gamesRef.current)] : s.reminderTimes,
    }));
  };

  const onTimeChange = (times: ReminderTime[]) => {
    setState((prev) => (prev ? { ...prev, reminderTimes: times } : prev));
    // Keep the optimistic value: discard in-flight reloads and skip the post-save one, or a
    // reload that reads storage before the next tap's chained save snaps the stepper back.
    reloadId.current += 1;
    void apply((s) => ({ ...s, reminderTimes: times }), { reloadAfter: false });
  };

  const masterOn = perm === 'granted' && !!state?.notificationsOn;
  const weeklyOn = !!state?.weeklyOn;
  const times = state?.reminderTimes.length ? state.reminderTimes : [suggestReminderTime(games)];
  const showCaption = !weeklyOn && !state?.checkInOptOut;
  const trackColor = { false: '#3A3A3A', true: Colors.dark.purp };

  return (
    <View style={styles.card}>
      <View style={styles.item}>
        <View style={styles.left}>
          <Ionicons name="notifications-outline" size={24} color="#B072BB" />
          <Text style={styles.label}>Allow notifications</Text>
        </View>
        <Switch
          value={masterOn}
          onValueChange={(v) => void onMasterSwitch(v)}
          disabled={state === null}
          trackColor={trackColor}
          accessibilityLabel="Allow notifications"
        />
      </View>

      {masterOn ? (
        <>
          <View style={styles.divider} />
          <View style={styles.item}>
            <View style={styles.left}>
              <Ionicons name="calendar-outline" size={24} color="#B072BB" />
              <Text style={styles.label}>Weekly game night reminder</Text>
            </View>
            <Switch
              value={weeklyOn}
              onValueChange={(v) => void onWeeklySwitch(v)}
              trackColor={trackColor}
              accessibilityLabel="Weekly game night reminder"
            />
          </View>

          {weeklyOn ? (
            <>
              <View style={styles.divider} />
              <TouchableOpacity
                style={styles.item}
                onPress={() => setPickerOpen((o) => !o)}
                activeOpacity={0.7}
                accessibilityState={{ expanded: pickerOpen }}
              >
                <View style={styles.left}>
                  <Ionicons name="time-outline" size={24} color="#B072BB" />
                  <Text style={styles.label}>Days and time</Text>
                </View>
                <View style={styles.right}>
                  <Text style={styles.value}>{formatReminderSummary(times)}</Text>
                  <Ionicons name={pickerOpen ? 'chevron-up' : 'chevron-down'} size={20} color="#666" />
                </View>
              </TouchableOpacity>
              {pickerOpen ? (
                <View style={styles.picker}>
                  <ReminderTimePicker value={times} onChange={onTimeChange} />
                </View>
              ) : null}
            </>
          ) : showCaption ? (
            <Text style={styles.caption}>{CHECK_IN_CAPTION}</Text>
          ) : null}
        </>
      ) : null}

      <NotificationsBlockedModal visible={blockedOpen} onClose={() => setBlockedOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#1A1A1A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    overflow: 'hidden',
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
    paddingHorizontal: 20,
    backgroundColor: 'transparent',
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    backgroundColor: 'transparent',
    flex: 1,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '50%',
    backgroundColor: 'transparent',
  },
  label: {
    fontSize: 16,
    color: Colors.dark.textPrimary,
    fontWeight: '500',
    backgroundColor: 'transparent',
    flexShrink: 1,
  },
  value: {
    fontSize: 14,
    color: Colors.dark.textMuted,
    backgroundColor: 'transparent',
    flexShrink: 1,
  },
  picker: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    backgroundColor: 'transparent',
  },
  caption: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    fontSize: 13,
    color: Colors.dark.textMuted,
    backgroundColor: 'transparent',
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(176,114,187,0.1)',
    marginHorizontal: 20,
  },
});
