import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@/components/Themed';

export default function SavePlayerToggle({
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <TouchableOpacity
      style={styles.saveToggleRow}
      onPress={onToggle}
      testID="save-player-toggle"
      accessibilityRole="checkbox"
      accessibilityLabel="Save player"
      accessibilityState={{ checked }}
    >
      <Ionicons
        name={checked ? 'checkbox' : 'square-outline'}
        size={18}
        color={checked ? '#B072BB' : '#666'}
      />
      <Text style={styles.saveToggleText}>Save player</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  saveToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  saveToggleText: { fontSize: 14, color: 'rgba(255,255,255,0.8)' },
});
