import React from 'react';
import { StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';

/** Small "PRO" badge. Callers carry the ", Pro" in their own a11y label. */
export default function ProTag() {
  return (
    <View style={styles.tag} accessible={false}>
      <Text style={styles.text}>PRO</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.55)',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    backgroundColor: 'transparent',
  },
  text: {
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1,
    color: Colors.dark.purp,
    backgroundColor: 'transparent',
  },
});
