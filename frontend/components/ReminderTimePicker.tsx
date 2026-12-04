import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import Colors from '@/constants/Colors';
import {
  WEEKDAY_NAMES,
  formatReminderHour,
  setReminderHour,
  toggleReminderDay,
  type ReminderTime,
} from '@/utils/reminderSchedule';

const DAYS = WEEKDAY_NAMES.map((n) => n.slice(0, 3));

export { formatReminderHour };

interface Props {
  /** Non-empty in every caller. One chip per picked weekday, one shared hour. */
  value: ReminderTime[];
  onChange(times: ReminderTime[]): void;
  fallbackHour?: number;
}

/** Day chips plus an hour stepper. Minute is always 0. No fixed heights, so large text never clips. */
export default function ReminderTimePicker({ value, onChange, fallbackHour }: Props) {
  const hour = value[0]?.hour ?? fallbackHour ?? 18;
  const setHour = (delta: number) => onChange(setReminderHour(value, (hour + delta + 24) % 24));

  return (
    <View style={styles.root}>
      <View style={styles.days}>
        {DAYS.map((label, i) => {
          const weekday = i + 1;
          const selected = value.some((t) => t.weekday === weekday);
          return (
            <Pressable
              key={label}
              onPress={() => onChange(toggleReminderDay(value, weekday, fallbackHour ?? 18))}
              accessibilityRole="button"
              accessibilityLabel={WEEKDAY_NAMES[i]}
              accessibilityState={{ selected }}
              style={[styles.chip, selected && styles.chipSelected]}
            >
              <Text
                style={[styles.chipText, selected && styles.chipTextSelected]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >{label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.stepper}>
        <Pressable
          onPress={() => setHour(-1)}
          accessibilityRole="button"
          accessibilityLabel="Earlier hour"
          style={styles.stepButton}
        >
          <Text style={styles.stepText}>−</Text>
        </Pressable>
        <Text style={styles.time} accessibilityLiveRegion="polite">
          {formatReminderHour(hour)}
        </Text>
        <Pressable
          onPress={() => setHour(1)}
          accessibilityRole="button"
          accessibilityLabel="Later hour"
          style={styles.stepButton}
        >
          <Text style={styles.stepText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignSelf: 'stretch', width: '100%' },
  days: { flexDirection: 'row', gap: 4, alignSelf: 'stretch' },
  chip: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipSelected: { backgroundColor: Colors.dark.purpAccent, borderColor: Colors.dark.purp },
  chipText: { fontSize: 13, fontWeight: '600', color: Colors.dark.textPrimary },
  chipTextSelected: { color: Colors.dark.textPrimary },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginTop: 14,
  },
  stepButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontSize: 22, color: Colors.dark.textPrimary },
  time: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.dark.textPrimary,
    minWidth: 110,
    textAlign: 'center',
  },
});
