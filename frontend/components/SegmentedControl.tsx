import React from 'react';
import { StyleSheet, TouchableOpacity, type StyleProp, type ViewStyle } from 'react-native';

import { Text, View } from '@/components/Themed';

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
  testID?: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedControlOption<T>[];
  value: T;
  /** Called on every press, including the already-selected option (the active game re-applies its banker). */
  onChange: (value: T) => void;
  /** Outer margins only; the look is fixed. */
  style?: StyleProp<ViewStyle>;
}

/** Two-or-more option switch in the active game's Banker/Direct look: flat purple pill, no borders. */
export default function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
}: SegmentedControlProps<T>) {
  return (
    <View style={[styles.track, style]}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <TouchableOpacity
            key={option.value}
            testID={option.testID}
            style={[styles.button, selected && styles.buttonSelected]}
            onPress={() => onChange(option.value)}
            activeOpacity={0.8}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
          >
            <Text style={[styles.label, selected && styles.labelSelected]}>{option.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 10,
    padding: 3,
  },
  button: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 8 },
  buttonSelected: { backgroundColor: '#49264F' },
  label: { fontSize: 14, fontWeight: '600', color: 'rgba(255,255,255,0.5)', backgroundColor: 'transparent' },
  labelSelected: { color: '#FFFFFF' },
});
