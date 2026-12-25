import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';

export interface ActivitySettingsBarProps {
  activityEnabled: boolean;
  onOpenActivity: () => void;
  settingsExpanded: boolean;
  onToggleSettings: () => void;
  settingsAccessibilityLabel: string;
}

export default function ActivitySettingsBar({
  activityEnabled,
  onOpenActivity,
  settingsExpanded,
  onToggleSettings,
  settingsAccessibilityLabel,
}: ActivitySettingsBarProps) {
  return (
    <View style={styles.bar}>
      <TouchableOpacity
        style={[styles.half, !activityEnabled && styles.disabled]}
        onPress={onOpenActivity}
        disabled={!activityEnabled}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel="Activity log"
        accessibilityHint="Opens the list of changes in this game"
        accessibilityState={activityEnabled ? undefined : { disabled: true }}
      >
        <Ionicons name="time-outline" size={17} color={Colors.dark.purp} />
        <Text style={styles.label}>ACTIVITY</Text>
      </TouchableOpacity>
      <View style={styles.divider} />
      <TouchableOpacity
        style={styles.half}
        onPress={onToggleSettings}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={settingsAccessibilityLabel}
        accessibilityHint={settingsExpanded ? 'Hides the game settings' : 'Shows the game settings'}
        accessibilityState={{ expanded: settingsExpanded }}
      >
        <Ionicons name="options-outline" size={17} color={Colors.dark.purp} />
        <Text style={styles.label}>SETTINGS</Text>
        <Ionicons
          name={settingsExpanded ? 'chevron-up' : 'chevron-down'}
          size={14}
          color={Colors.dark.textMuted}
        />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: Colors.dark.border,
    backgroundColor: 'transparent',
  },
  half: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  disabled: {
    opacity: 0.4,
  },
  divider: {
    width: 1,
    backgroundColor: Colors.dark.border,
  },
  label: {
    fontSize: 11,
    fontWeight: 'bold',
    color: Colors.dark.purp,
    textTransform: 'uppercase',
    letterSpacing: 3,
    backgroundColor: 'transparent',
  },
});
