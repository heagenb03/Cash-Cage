import React from 'react';
import { StyleProp, StyleSheet, TouchableOpacity, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Colors from '@/constants/Colors';

export interface ActivityIconButtonProps {
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}

export default function ActivityIconButton({ onPress, style }: ActivityIconButtonProps) {
  return (
    <TouchableOpacity
      style={[styles.button, style]}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel="Activity log"
      accessibilityHint="Opens the list of changes in this game"
    >
      <Ionicons name="time-outline" size={22} color={Colors.dark.purp} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
