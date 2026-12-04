import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Switch, TouchableOpacity } from 'react-native';

import ReminderTimePicker, { formatReminderHour } from '@/components/ReminderTimePicker';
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
import { suggestReminderTime, WEEKDAY_NAMES, type ReminderTime } from '@/utils/reminderSchedule';

const DAY_PLURALS = WEEKDAY_NAMES.map((n) => `${n}s`);

export function formatReminderTime(t: ReminderTime): string {
  return `${DAY_PLURALS[(t.weekday - 1 + 7) % 7]} at ${formatReminderHour(t.hour)}`;
}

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

  const denied = perm === 'denied';

  // Returns false when permission blocks the switch from turning on.
  const ensurePermission = async (): Promise<boolean> => {
    if (perm === 'granted') return true;
    if (perm === 'denied') return false;
    const res = await merged.requestPermission();
    if (res === 'granted') {
      setPerm('granted');
      return true;
    }
    setPerm('denied');
    return false;
  };

  const apply = async (
    transform: (s: ReminderState) => ReminderState,
    opts: { reloadAfter: boolean } = { reloadAfter: true },
  ) => {
    await updateReminderState(uid, gamesRef.current, transform, { deps });
    if (opts.reloadAfter) await reload();
  };

  const onReminderSwitch = async (on: boolean) => {
    if (on && !(await ensurePermission())) return;
    await apply((s) => ({
      ...s,
      weeklyOn: on,
      notificationsOn: on ? true : s.notificationsOn,
      reminderTimes:
        on && s.reminderTimes.length === 0 ? [suggestReminderTime(gamesRef.current)] : s.reminderTimes,
    }));
  };

  const onNudgeSwitch = async (on: boolean) => {
    if (on && !(await ensurePermission())) return;
    await apply((s) => ({
      ...s,
      checkInOptOut: !on,
      notificationsOn: on ? true : s.notificationsOn,
    }));
  };

  const onTimeChange = (times: ReminderTime[]) => {
    setState((prev) => (prev ? { ...prev, reminderTimes: times } : prev));
    // Keep the optimistic value: discard in-flight reloads and skip the post-save one, or a
    // reload that reads storage before the next tap's chained save snaps the stepper back.
    reloadId.current += 1;
    void apply((s) => ({ ...s, reminderTimes: times }), { reloadAfter: false });
  };

  const time = state?.reminderTimes[0] ?? suggestReminderTime(games);
  const reminderOn = !denied && !!state?.notificationsOn && !!state?.weeklyOn;
  const nudgeOn = !denied && !!state?.notificationsOn && !state?.checkInOptOut;
  const trackColor = { false: '#3A3A3A', true: Colors.dark.purp };

  return (
    <View style={styles.card}>
      <View style={styles.item}>
        <View style={styles.left}>
          <Ionicons name="notifications-outline" size={24} color="#B072BB" />
          <Text style={styles.label}>Game night reminder</Text>
        </View>
        <Switch
          value={reminderOn}
          onValueChange={(v) => void onReminderSwitch(v)}
          disabled={denied || state === null}
          trackColor={trackColor}
          accessibilityLabel="Game night reminder"
        />
      </View>

      <View style={styles.divider} />

      <TouchableOpacity
        style={[styles.item, denied && styles.disabled]}
        onPress={() => setPickerOpen((o) => !o)}
        disabled={denied}
        activeOpacity={0.7}
        accessibilityState={{ expanded: pickerOpen, disabled: denied }}
      >
        <View style={styles.left}>
          <Ionicons name="calendar-outline" size={24} color="#B072BB" />
          <Text style={styles.label}>Day and time</Text>
        </View>
        <View style={styles.right}>
          <Text style={styles.value}>{formatReminderTime(time)}</Text>
          <Ionicons name={pickerOpen ? 'chevron-up' : 'chevron-down'} size={20} color="#666" />
        </View>
      </TouchableOpacity>
      {pickerOpen && !denied ? (
        <View style={styles.picker}>
          <ReminderTimePicker
            value={state?.reminderTimes.length ? state.reminderTimes : [time]}
            onChange={onTimeChange}
          />
        </View>
      ) : null}

      <View style={styles.divider} />

      <View style={styles.item}>
        <View style={styles.left}>
          <Ionicons name="time-outline" size={24} color="#B072BB" />
          <Text style={styles.label}>Nudge me if I haven't hosted in a while</Text>
        </View>
        <Switch
          value={nudgeOn}
          onValueChange={(v) => void onNudgeSwitch(v)}
          disabled={denied || state === null}
          trackColor={trackColor}
          accessibilityLabel="Nudge me if I haven't hosted in a while"
        />
      </View>

      {denied ? (
        <>
          <View style={styles.divider} />
          <TouchableOpacity
            style={styles.item}
            onPress={() => void Linking.openSettings()}
            activeOpacity={0.7}
          >
            <View style={styles.left}>
              <Ionicons name="settings-outline" size={24} color="#B072BB" />
              <Text style={styles.label}>Turn on in iOS Settings</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#666" />
          </TouchableOpacity>
        </>
      ) : null}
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
  disabled: { opacity: 0.5 },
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
  divider: {
    height: 1,
    backgroundColor: 'rgba(176,114,187,0.1)',
    marginHorizontal: 20,
  },
});
