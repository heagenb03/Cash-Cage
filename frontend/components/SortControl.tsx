import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View as RNView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { useReduceMotion } from '@/hooks/useReduceMotion';
import { LEADERBOARD_SORT_KEYS, type LeaderboardSortKey } from '@/utils/tableStats';

const PURPLE = '#B072BB';

export interface SortOption<K extends string> {
  key: K;
  label: string;
}

const LEADERBOARD_SORT_LABEL: Record<LeaderboardSortKey, string> = {
  net: 'Net',
  games: 'Games',
  name: 'Name',
  lastPlayed: 'Last played',
};

export const LEADERBOARD_SORT_OPTIONS: readonly SortOption<LeaderboardSortKey>[] =
  LEADERBOARD_SORT_KEYS.map((key) => ({ key, label: LEADERBOARD_SORT_LABEL[key] }));

interface Props<K extends string> {
  options: readonly SortOption<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Names the control for screen readers; the current sort is appended ("<label>, by Net"). */
  accessibilityLabel?: string;
  /** Room beside the header label on the control's side (ActiveHudSectionHeader's `left` slot); null/absent = unknown. */
  space?: number | null;
  /** Which side of the header the control sits on; the menu card aligns to the same edge. */
  align?: 'left' | 'right';
  /** Prefix for every internal testID (`<id>`, `<id>-measure`, `<id>-card`, ...). */
  testID?: string;
}

/** The header slot's padding between the trigger and the header label. */
const SLOT_PAD = 8;
/** Chevron (12) plus its marginLeft (3) in the full trigger. */
const CHEVRON_W = 15;

/**
 * The label box's rendered width for a measured label: rounded up, plus 1 for sub-pixel
 * rounding. The fit check and the label's minWidth both use it, so they cannot disagree.
 */
const labelBoxWidth = (measured: number): number => Math.ceil(measured) + 1;

/**
 * True when the full "<Label> ⌄" trigger would run into the header label, so only the
 * chevron should show (bug-644). Unknown space or width keeps the full form.
 */
export function sortTriggerCompact(
  space: number | null | undefined,
  fullWidth: number | null,
): boolean {
  if (space == null || fullWidth == null) return false;
  return fullWidth + SLOT_PAD > space;
}

/** A box in page coordinates: measure()'s pageX, pageY, width, height. */
export interface MeasuredRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Gap between the trigger and the card, and the card's minimum clearance from the window bottom. */
const MENU_GAP = 6;
const BOTTOM_MARGIN = 8;
/** The card's minWidth (styles.card); the left-aligned card is clamped so it stays on screen. */
const CARD_MIN_WIDTH = 180;
/**
 * Card height before its first onLayout: N items x 44 minHeight + (N - 1) x 1px dividers
 * + 2 x 1px border. onLayout replaces it with the real height (e.g. under large text).
 */
export function estimatedCardHeight(count: number): number {
  return count * 44 + (count - 1) + 2;
}

/**
 * Where the menu card goes, in the Modal root's own coordinates. Both rects come from
 * measure() page coordinates, never measureInWindow: on Android (Pixel_9, Android 15,
 * measured) measureInWindow subtracts the status bar (54dp) for views in the activity
 * window but not for the Modal's window, so the trigger read 54dp high while the Modal
 * root read y 0. measure()'s pageX/pageY count from the screen top for both on Android
 * and from the root window for both on iOS. The trigger is still translated by the
 * Modal root's page origin rather than assuming it is 0. The card aligns to the trigger's
 * right edge by default (its left edge when align is 'left') and sits MENU_GAP below it,
 * or flips above it (bottom edge MENU_GAP over the trigger's top) when below would run
 * within BOTTOM_MARGIN of the Modal's bottom.
 */
export function menuPosition(
  trigger: MeasuredRect,
  modal: MeasuredRect,
  cardHeight: number,
  align?: 'right',
): { top: number; right: number };
export function menuPosition(
  trigger: MeasuredRect,
  modal: MeasuredRect,
  cardHeight: number,
  align: 'left',
): { top: number; left: number };
export function menuPosition(
  trigger: MeasuredRect,
  modal: MeasuredRect,
  cardHeight: number,
  align: 'left' | 'right',
): { top: number; right: number } | { top: number; left: number };
export function menuPosition(
  trigger: MeasuredRect,
  modal: MeasuredRect,
  cardHeight: number,
  align: 'left' | 'right' = 'right',
): { top: number; right: number } | { top: number; left: number } {
  const triggerTop = trigger.y - modal.y;
  const below = triggerTop + trigger.height + MENU_GAP;
  const top =
    below + cardHeight > modal.height - BOTTOM_MARGIN
      ? Math.max(0, triggerTop - MENU_GAP - cardHeight)
      : below;
  if (align === 'left') {
    const left = Math.max(
      BOTTOM_MARGIN,
      Math.min(trigger.x - modal.x, modal.width - CARD_MIN_WIDTH - BOTTOM_MARGIN),
    );
    return { top, left };
  }
  const right = modal.width - (trigger.x + trigger.width - modal.x);
  return { top, right };
}

/**
 * A generic header sort trigger and its floating menu (the Leaderboard and the active
 * game's Players and Completed headers). The menu is a transparent Modal whose card sits
 * under the trigger, measured on open: right-aligned by default, left-aligned when
 * align="left".
 */
export default function SortControl<K extends string>({
  options,
  value,
  onChange,
  space,
  accessibilityLabel = 'Sort',
  align = 'right',
  testID = 'leaderboard-sort',
}: Props<K>) {
  const reduceMotion = useReduceMotion();
  const triggerRef = useRef<RNView>(null);
  const rootRef = useRef<RNView>(null);
  const [open, setOpen] = useState(false);
  // Both measurements are needed before the card is placed; until then it stays invisible.
  const [anchor, setAnchor] = useState<MeasuredRect | null>(null);
  const [modalRect, setModalRect] = useState<MeasuredRect | null>(null);
  const [cardHeight, setCardHeight] = useState(estimatedCardHeight(options.length));
  const label = options.find((o) => o.key === value)?.label ?? '';
  // Width of every sort label alone, from hidden one-line copies measured up front, so a
  // sort change decides from a known width and never flashes the full form.
  const [labelWidths, setLabelWidths] = useState<Partial<Record<K, number>>>({});
  const measuredLabel = labelWidths[value];
  const fullWidth = measuredLabel == null ? null : labelBoxWidth(measuredLabel) + CHEVRON_W;
  const compact = sortTriggerCompact(space, fullWidth);

  const openMenu = useCallback(() => {
    setAnchor(null);
    setModalRect(null);
    setOpen(true);
    triggerRef.current?.measure((_x, _y, width, height, pageX, pageY) => {
      if (width > 0 && height > 0) setAnchor({ x: pageX, y: pageY, width, height });
    });
  }, []);

  // Measure the Modal root once it is shown. The effect covers a root that is already
  // laid out; onLayout covers native, where it may not be yet (a zero-size answer is
  // ignored and onLayout measures again).
  const measureRoot = useCallback(() => {
    rootRef.current?.measure((_x, _y, width, height, pageX, pageY) => {
      if (width > 0 && height > 0) setModalRect({ x: pageX, y: pageY, width, height });
    });
  }, []);
  useEffect(() => {
    if (open) measureRoot();
  }, [open, measureRoot]);

  const position = anchor && modalRect ? menuPosition(anchor, modalRect, cardHeight, align) : null;

  const close = useCallback(() => setOpen(false), []);

  // The value can change from outside while the menu is open (e.g. a uid reset).
  useEffect(() => {
    setOpen(false);
  }, [value]);

  const choose = useCallback(
    (key: K) => {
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
        hitSlop={compact ? { top: 16, bottom: 16, left: 8, right: 8 } : { top: 14, bottom: 14, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={`${accessibilityLabel}, by ${label}`}
        accessibilityState={{ expanded: open }}
        testID={testID}
        style={[
          styles.trigger,
          compact && styles.triggerCompact,
          compact && align === 'left' && styles.triggerCompactLeft,
        ]}
      >
        {compact ? null : (
          <Text
            style={[
              styles.triggerLabel,
              // Never narrower than the hidden copy that decided this form fits (+1 for
              // sub-pixel rounding), so the glyphs cannot be clipped by a short box.
              measuredLabel == null ? null : { minWidth: labelBoxWidth(measuredLabel) },
            ]}
            maxFontSizeMultiplier={1.3}
            numberOfLines={1}
          >
            {label}
          </Text>
        )}
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={12}
          color={PURPLE}
          style={compact ? undefined : styles.chevron}
        />
      </Pressable>
      <RNView
        testID={`${testID}-measure`}
        style={[styles.measureLayer, align === 'left' && styles.measureLayerLeft]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {options.map(({ key, label: optionLabel }) => (
          <Text
            key={key}
            testID={`${testID}-measure-text-${key}`}
            style={[styles.triggerLabel, styles.measureText, align === 'left' && styles.measureTextLeft]}
            maxFontSizeMultiplier={1.3}
            numberOfLines={1}
            onLayout={(e) => {
              const width = e.nativeEvent.layout.width;
              setLabelWidths((prev) => (prev[key] === width ? prev : { ...prev, [key]: width }));
            }}
          >
            {optionLabel}
          </Text>
        ))}
      </RNView>
      <Modal
        visible={open}
        transparent
        animationType={reduceMotion ? 'none' : 'fade'}
        onRequestClose={close}
        // Android: let the backdrop cover the whole screen. Placement does not rely on
        // these; menuPosition translates by the Modal root's own measured origin.
        statusBarTranslucent
        navigationBarTranslucent
      >
        <RNView
          ref={rootRef}
          onLayout={measureRoot}
          style={styles.root}
          testID={`${testID}-root`}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={close}
            accessibilityLabel="Close sort menu"
            testID={`${testID}-backdrop`}
          />
          <View
            pointerEvents={position ? 'auto' : 'none'}
            onLayout={(e) => {
              const h = e.nativeEvent.layout.height;
              if (h > 0 && h !== cardHeight) setCardHeight(h);
            }}
            testID={`${testID}-card`}
            style={[
              styles.card,
              position ?? (align === 'left' ? styles.unmeasuredLeft : styles.unmeasured),
            ]}
          >
            {options.map(({ key, label: optionLabel }, i) => {
              const selected = key === value;
              return (
                <Pressable
                  key={key}
                  onPress={() => choose(key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  testID={`${testID}-${key}`}
                  style={[styles.item, i > 0 && styles.itemDivider]}
                >
                  <Text style={[styles.itemLabel, selected && styles.itemLabelSelected]}>
                    {optionLabel}
                  </Text>
                  {selected ? <Ionicons name="checkmark" size={16} color={PURPLE} /> : null}
                </Pressable>
              );
            })}
          </View>
        </RNView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  // Full-screen Modal root: the origin the card is positioned against.
  root: {
    flex: 1,
    backgroundColor: 'transparent',
  },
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
  // Chevron only: right-aligned in a 28pt box; hitSlop 16/16/8/8 makes it 44pt square.
  triggerCompact: {
    minWidth: 28,
    justifyContent: 'flex-end',
  },
  triggerCompactLeft: {
    justifyContent: 'flex-start',
  },
  // Hidden copy of the label, measured unwrapped (the slot is only as wide as the trigger).
  measureLayer: {
    position: 'absolute',
    right: 0,
    top: 0,
    width: 400,
    opacity: 0,
    alignItems: 'flex-end',
  },
  measureLayerLeft: {
    right: undefined,
    left: 0,
    alignItems: 'flex-start',
  },
  // The copies stack on top of each other; each is measured on its own.
  measureText: {
    position: 'absolute',
    right: 0,
    top: 0,
  },
  measureTextLeft: {
    right: undefined,
    left: 0,
  },
  card: {
    position: 'absolute',
    minWidth: CARD_MIN_WIDTH,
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
  // Before both measure() calls answer: mounted (so it lays out) but not visible.
  unmeasured: {
    top: 0,
    right: 0,
    opacity: 0,
  },
  unmeasuredLeft: {
    top: 0,
    left: 0,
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
