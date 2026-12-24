import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import Colors from '@/constants/Colors';
import { updateStoreLink } from '@/utils/updateStoreLink';

/**
 * Full-screen blocker shown when /config/app demands a newer build. It owns every
 * touch (nothing behind it is tappable) and has no close control. Local data is
 * untouched; the only way out is the store.
 */
export default function UpdateRequiredScreen(): React.ReactElement {
  const { url, label } = updateStoreLink();
  return (
    <View style={styles.root} accessibilityViewIsModal>
      <Text style={styles.title} accessibilityRole="header">
        Update required
      </Text>
      <Text style={styles.body}>
        This version of Cash Cage is no longer supported. Update to keep using it. Your games stay on
        this device.
      </Text>
      <Pressable
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
        onPress={() => {
          Linking.openURL(url).catch(() => undefined);
        }}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Text style={styles.buttonLabel}>{label}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  title: {
    color: Colors.dark.textPrimary,
    fontSize: 26,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 12,
  },
  body: {
    color: Colors.dark.textPrimary,
    fontSize: 16,
    lineHeight: 23,
    textAlign: 'center',
    marginBottom: 32,
  },
  button: {
    minHeight: 52,
    alignSelf: 'center',
    width: '100%',
    maxWidth: 420,
    borderRadius: 14,
    backgroundColor: '#B072BB',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  buttonPressed: { opacity: 0.85 },
  buttonLabel: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
});
