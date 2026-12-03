import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import {
  StyleProp,
  StyleSheet,
  TouchableOpacity,
  ViewStyle,
} from 'react-native';

import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import type { UpgradeCardCopy } from '@/utils/upgradeCardCopy';

type DismissProps =
  | {
      /** Present: a close button replaces the chevron. */
      onDismiss: () => void;
      /** Accessibility label for the close button. */
      dismissLabel: string;
    }
  | { onDismiss?: undefined; dismissLabel?: undefined };

export type UpgradeCardProps = {
  copy: UpgradeCardCopy;
  onPress: () => void;
  /** Margins from the caller. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
} & DismissProps;

const HINT = 'Opens Cash Cage Pro plans';

export default function UpgradeCard({
  copy,
  onPress,
  onDismiss,
  dismissLabel,
  style,
  testID,
}: UpgradeCardProps) {
  // In the dismiss variant the column sits inside a column-laid-out button, so
  // flex: 1 would act on height and collapse it; only the chevron row needs it.
  const body = (
    <View style={onDismiss ? styles.textColumnPlain : styles.textColumn}>
      <Text style={styles.label}>{copy.label}</Text>
      <Text style={styles.headline}>{copy.headline}</Text>
      <Text style={styles.sub}>{copy.sub}</Text>
    </View>
  );

  if (!onDismiss) {
    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={copy.a11yLabel}
        accessibilityHint={HINT}
        testID={testID}
        style={[styles.frame, style]}
      >
        {body}
        <Ionicons name="chevron-forward" size={20} color="#B072BB" />
      </TouchableOpacity>
    );
  }

  return (
    <View testID={testID} style={[styles.frame, style]}>
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={copy.a11yLabel}
        accessibilityHint={HINT}
        style={styles.mainButton}
      >
        {body}
      </TouchableOpacity>
      <TouchableOpacity
        onPress={onDismiss}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={dismissLabel}
      >
        <Ionicons name="close" size={20} color="#8A8A8A" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: '#1A1A1A',
    borderWidth: 1,
    borderColor: '#2A2A2A',
    borderRadius: 12,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  mainButton: { flex: 1 },
  textColumn: { flex: 1, backgroundColor: 'transparent' },
  textColumnPlain: { backgroundColor: 'transparent' },
  label: {
    fontSize: 10,
    fontWeight: 'bold',
    letterSpacing: 1.5,
    color: 'rgba(176,114,187,0.8)',
  },
  headline: {
    fontSize: 17,
    fontWeight: '600',
    color: Colors.dark.textPrimary,
    marginTop: 4,
  },
  sub: { fontSize: 13, color: '#8A8A8A', marginTop: 4 },
});
