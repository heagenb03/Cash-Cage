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

/** The trigger's box from measureInWindow. */
export interface TriggerRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Gap between the trigger and the card, and the card's minimum clearance from the window bottom. */
const MENU_GAP = 6;
const BOTTOM_MARGIN = 8;
/**
 * Card height before its first onLayout: 4 items x 44 minHeight + 3 x 1px dividers
 * + 2 x 1px border. onLayout replaces it with the real height (e.g. under large text).
 */
export const ESTIMATED_CARD_HEIGHT = 4 * 44 + 3 + 2;

/**
 * Where the menu card goes: right-aligned with the trigger, below it, or flipped
 * above it (bottom edge MENU_GAP over the trigger's top) when below would run past
 * the window bottom.
 */
export function menuPosition(
  rect: TriggerRect,
  cardHeight: number,
  windowWidth: number,
  windowHeight: number,
): { top: number; right: number } {
  const right = windowWidth - (rect.x + rect.width);
  const below = rect.y + rect.height + MENU_GAP;
  if (below + cardHeight > windowHeight - BOTTOM_MARGIN) {
    return { top: Math.max(0, rect.y - MENU_GAP - cardHeight), right };
  }
  return { top: below, right };
}

/**
 * The Leaderboard header's sort trigger and its floating menu. The menu is a
 * transparent Modal whose card sits right-aligned under the trigger, measured on open.
 */
export default function LeaderboardSortControl({ value, onChange }: Props) {
  const reduceMotion = useReduceMotion();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const triggerRef = useRef<RNView>(null);
  const [open, setOpen] = useState(false);
  // Null until the trigger is measured; the card stays mounted but invisible until then.
  const [anchor, setAnchor] = useState<TriggerRect | null>(null);
  const [cardHeight, setCardHeight] = useState(ESTIMATED_CARD_HEIGHT);
  const label = LEADERBOARD_SORT_LABEL[value];

  const openMenu = useCallback(() => {
    setAnchor(null);
    setOpen(true);
    triggerRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
    });
  }, []);
  const position = anchor ? menuPosition(anchor, cardHeight, windowWidth, windowHeight) : null;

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
        hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}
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
        // Android: without these the Modal's window starts below the status bar, while
        // measureInWindow (edge-to-edge app) counts from the screen top, so the card
        // landed ~52dp too high. iOS ignores both.
        statusBarTranslucent
        navigationBarTranslucent
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={close}
          accessibilityLabel="Close sort menu"
          testID="leaderboard-sort-backdrop"
        />
        <View
          pointerEvents={position ? 'auto' : 'none'}
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            if (h > 0 && h !== cardHeight) setCardHeight(h);
          }}
          testID="leaderboard-sort-card"
          style={[styles.card, position ?? styles.unmeasured]}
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
