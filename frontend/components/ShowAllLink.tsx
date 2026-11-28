import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Text } from '@/components/Themed';

interface Props {
  /** True while the section shows every item. */
  expanded: boolean;
  /** Item count with everything shown. */
  total: number;
  /** What the section lists, for screen readers ("table records", "leaderboard players"). */
  noun: string;
  onPress: () => void;
}

/** The "Show all N" / "Show fewer" toggle under a previewed account section. */
export default function ShowAllLink({ expanded, total, noun, onPress }: Props) {
  const text = expanded ? 'Show fewer' : `Show all ${total}`;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={`${text} ${noun}`}
      style={styles.row}
    >
      <Text style={styles.text}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    paddingVertical: 10,
    marginBottom: 12,
    backgroundColor: 'transparent',
  },
  text: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B072BB',
    backgroundColor: 'transparent',
  },
});
