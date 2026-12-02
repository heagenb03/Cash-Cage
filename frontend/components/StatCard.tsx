import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import ProTag from '@/components/ProTag';
import Colors from '@/constants/Colors';

interface StatCardProps {
  label: string;
  value: string;
  valueColor?: string;
  title?: string;
  detail?: string;
  onPressTitle?: () => void;
  titleAccessibilityLabel?: string;
  /** Show a PRO tag after the label (trial users on Pro stats). */
  tag?: boolean;
  testID?: string;
}

export default function StatCard({
  label,
  value,
  valueColor,
  title,
  detail,
  onPressTitle,
  titleAccessibilityLabel,
  tag,
  testID,
}: StatCardProps) {
  const titleText = title ? (
    <Text style={styles.title} numberOfLines={1}>
      {title}
    </Text>
  ) : null;

  return (
    <View style={styles.card} testID={testID}>
      {tag ? (
        <View style={styles.labelRow}>
          <Text
            style={styles.labelInRow}
            numberOfLines={1}
            accessibilityLabel={`${label}, Pro`}
          >
            {label}
          </Text>
          <ProTag />
        </View>
      ) : (
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
      )}
      <View style={styles.row}>
        <View style={styles.left}>
          {titleText && onPressTitle ? (
            <Pressable
              onPress={onPressTitle}
              accessibilityRole="button"
              accessibilityLabel={titleAccessibilityLabel}
              hitSlop={8}
            >
              {titleText}
            </Pressable>
          ) : (
            titleText
          )}
          {detail ? (
            <Text style={styles.detail} numberOfLines={1}>
              {detail}
            </Text>
          ) : null}
        </View>
        <Text
          style={[styles.value, valueColor ? { color: valueColor } : null]}
        >
          {value}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#1A1A1A',
    borderWidth: 1,
    borderColor: '#2A2A2A',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  label: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: 'rgba(176,114,187,0.65)',
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  labelInRow: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: 'rgba(176,114,187,0.65)',
    flexShrink: 1,
    backgroundColor: 'transparent',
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
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.dark.textPrimary,
    flexShrink: 1,
    backgroundColor: 'transparent',
  },
  detail: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 2,
    backgroundColor: 'transparent',
  },
  value: {
    fontFamily: 'SpaceMono',
    fontSize: 15,
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
});
