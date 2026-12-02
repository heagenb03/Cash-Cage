import React, { useCallback, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View as RNView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { useReduceMotion } from '@/hooks/useReduceMotion';
import { LEADERBOARD_SORT_KEYS, type LeaderboardSortKey } from '@/utils/tableStats';

const PURPLE = '#B072BB';

export const LEADERBOARD_SORT_LABEL: Record<LeaderboardSortKey, string> = {
  net: 'Net',
  games: 'Games',
  name: 'Name',
  lastPlayed: 'Last played',
};

interface Props {
  value: LeaderboardSortKey;
  onChange: (key: LeaderboardSortKey) => void;
}

interface Anchor {
  top: number;
  right: number;
}

/**
 * The Leaderboard header's sort trigger and its floating menu. The menu is a
 * transparent Modal whose card sits right-aligned under the trigger, measured on open.
 */
export default function LeaderboardSortControl({ value, onChange }: Props) {
  const reduceMotion = useReduceMotion();
  const { width: windowWidth } = useWindowDimensions();
  const triggerRef = useRef<RNView>(null);
  const [open, setOpen] = useState(false);
  // Null until the trigger is measured; the card stays mounted but invisible until then.
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const label = LEADERBOARD_SORT_LABEL[value];

  const openMenu = useCallback(() => {
    setAnchor(null);
    setOpen(true);
    triggerRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ top: y + height + 6, right: windowWidth - (x + width) });
    });
  }, [windowWidth]);

  const close = useCallback(() => setOpen(false), []);

  const choose = useCallback(
    (key: LeaderboardSortKey) => {
      onChange(key);
      setOpen(false);
    },
    [onChange],
  );

  return (
    <>
      <Pressable
        ref={triggerRef}
        onPress={openMenu}
        hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={`Sort leaderboard, by ${label}`}
        accessibilityState={{ expanded: open }}
        testID="leaderboard-sort"
        style={styles.trigger}
      >
        <Text style={styles.triggerLabel}>{label}</Text>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={12}
          color={PURPLE}
          style={styles.chevron}
        />
      </Pressable>
      <Modal
        visible={open}
        transparent
        animationType={reduceMotion ? 'none' : 'fade'}
        onRequestClose={close}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={close}
          accessibilityLabel="Close sort menu"
          testID="leaderboard-sort-backdrop"
        />
        <View
          pointerEvents={anchor ? 'auto' : 'none'}
          style={[
            styles.card,
            anchor ? { top: anchor.top, right: anchor.right } : styles.unmeasured,
          ]}
        >
          {LEADERBOARD_SORT_KEYS.map((key, i) => {
            const selected = key === value;
            return (
              <Pressable
                key={key}
                onPress={() => choose(key)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                testID={`leaderboard-sort-${key}`}
                style={[styles.item, i > 0 && styles.itemDivider]}
              >
                <Text style={[styles.itemLabel, selected && styles.itemLabelSelected]}>
                  {LEADERBOARD_SORT_LABEL[key]}
                </Text>
                {selected ? <Ionicons name="checkmark" size={16} color={PURPLE} /> : null}
              </Pressable>
            );
          })}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  triggerLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: PURPLE,
    backgroundColor: 'transparent',
  },
  chevron: {
    marginLeft: 3,
  },
  card: {
    position: 'absolute',
    minWidth: 180,
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    elevation: 8,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOpacity: 0.5,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
      },
      default: {},
    }),
  },
  // Before measureInWindow answers: mounted (so it lays out) but not visible.
  unmeasured: {
    top: 0,
    right: 0,
    opacity: 0,
  },
  item: {
    minHeight: 44,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  itemDivider: {
    borderTopWidth: 1,
    borderTopColor: '#2A2A2A',
  },
  itemLabel: {
    fontSize: 15,
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
  itemLabelSelected: {
    fontWeight: '700',
    color: PURPLE,
  },
});
