import React, { useId, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { sentenceCase } from '@/utils/statGate';

/**
 * Absolute-fill diagonal gradient (#202020 top-left to #1A1420 bottom-right).
 * Measures itself and draws an Svg of that numeric size, since percent sizes
 * did not fill the card on Android.
 */
export function GradientFill() {
  const gradientId = `lockedFill${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  };
  return (
    <View style={styles.fill} onLayout={onLayout} pointerEvents="none">
      {size.width > 0 && size.height > 0 ? (
        <Svg width={size.width} height={size.height}>
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#202020" />
              <Stop offset="1" stopColor="#1A1420" />
            </LinearGradient>
          </Defs>
          <Rect
            x={0}
            y={0}
            width={size.width}
            height={size.height}
            fill={`url(#${gradientId})`}
          />
        </Svg>
      ) : null}
    </View>
  );
}

interface LockedStatCardProps {
  label: string;
  name?: string;
  onPressName?: () => void;
  nameAccessibilityLabel?: string;
  onPress: () => void;
  testID?: string;
}

/** Paywalled stat card: label and a lock only. Tapping it opens the paywall. */
export default function LockedStatCard({
  label,
  name,
  onPressName,
  nameAccessibilityLabel,
  onPress,
  testID,
}: LockedStatCardProps) {
  const lock = (
    <Ionicons name="lock-closed" size={18} color={Colors.dark.textPrimary} />
  );
  const nameText = name ? (
    <Text style={styles.name} numberOfLines={1}>
      {name}
    </Text>
  ) : null;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${sentenceCase(label)}, Pro stat`}
      accessibilityHint="Double-tap to see Pro"
      testID={testID}
      style={[styles.card, !name && styles.cardLabelOnly]}
    >
      <GradientFill />
      {name ? (
        <>
          <Text style={styles.label} numberOfLines={1}>
            {label}
          </Text>
          <View style={styles.row}>
            <View style={styles.left}>
              {onPressName ? (
                <Pressable
                  onPress={onPressName}
                  accessibilityRole="button"
                  accessibilityLabel={nameAccessibilityLabel}
                  hitSlop={8}
                >
                  {nameText}
                </Pressable>
              ) : (
                nameText
              )}
            </View>
            {lock}
          </View>
        </>
      ) : (
        <View style={styles.row}>
          <Text style={[styles.label, styles.labelFlex]} numberOfLines={1}>
            {label}
          </Text>
          {lock}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 8,
    overflow: 'hidden',
  },
  cardLabelOnly: {
    paddingVertical: 16,
  },
  fill: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'transparent',
  },
  label: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: 'rgba(176,114,187,0.65)',
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  labelFlex: {
    flex: 1,
    marginBottom: 0,
    marginRight: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  left: {
    flex: 1,
    marginRight: 12,
    backgroundColor: 'transparent',
  },
  name: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.dark.textPrimary,
    flexShrink: 1,
    backgroundColor: 'transparent',
  },
});
