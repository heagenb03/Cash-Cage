import React, { useCallback, useRef, useMemo, useState } from 'react';
import { StyleSheet, Animated } from 'react-native';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { Text, View } from '@/components/Themed';
import { useReduceMotion } from '@/hooks/useReduceMotion';

interface HudSectionHeaderProps {
  label: string;
  onAction?: () => void;
  actionIcon?: string;
  centered?: boolean;
  showSettingsIcon?: boolean;
  onSettingsPress?: () => void;
  /** Screen-reader label and hint for the action icon. Pass both whenever onAction is set. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /**
   * Centered mode only: content pinned to the right end of the line, masking its tail.
   * A function gets the room between the label's right edge and the header's right edge
   * (null until both are laid out), so it can shrink rather than cover the label (bug-644).
   */
  right?: React.ReactNode | ((space: number | null) => React.ReactNode);
  /** Screen-reader label for the section label Text (e.g. "Nights, Pro"). Separate from the action icon's accessibilityLabel. */
  labelAccessibilityLabel?: string;
}

/** Largest system-text scale for a label that shares its line with a right-slot control. */
export const RIGHT_SLOT_LABEL_MAX_SCALE = 2.4;
/** Vertical padding that makes a right-slot header 44pt tall (about 16pt of label). */
const RIGHT_SLOT_TOUCH_PAD = 14;

export default function HudSectionHeader({
  label,
  onAction,
  actionIcon,
  centered = false,
  showSettingsIcon = false,
  onSettingsPress,
  accessibilityLabel,
  accessibilityHint,
  right,
  labelAccessibilityLabel,
}: HudSectionHeaderProps) {
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const settingsScaleAnim = useRef(new Animated.Value(1)).current;
  const reduceMotion = useReduceMotion();
  const [headerWidth, setHeaderWidth] = useState<number | null>(null);
  const [labelEnd, setLabelEnd] = useState<number | null>(null);
  const space = headerWidth != null && labelEnd != null ? headerWidth - labelEnd : null;
  const rightContent = typeof right === 'function' ? right(space) : right;
  // Only a function slot needs the measurements; other headers skip the layout state.
  const measures = typeof right === 'function';

  const animateScaleDown = useCallback((scaleValue: number = 0.945) => {
    if (!reduceMotion) {
      Animated.spring(scaleAnim, {
        toValue: scaleValue,
        tension: 300,
        friction: 20,
        useNativeDriver: true
      }).start();
    }
  }, [reduceMotion, scaleAnim]);

  const animateScaleUp = useCallback((velocity: number = 0) => {
    if (!reduceMotion) {
      Animated.spring(scaleAnim, {
        toValue: 1,
        tension: 200,
        friction: 15,
        velocity,
        useNativeDriver: true
      }).start();
    }
  }, [reduceMotion, scaleAnim]);

  const handleTapSuccess = useCallback(() => {
    if (onAction) {
      onAction();
    }
  }, [onAction]);

  const handleSettingsTap = useCallback(() => {
    if (onSettingsPress) {
      onSettingsPress();
    }
  }, [onSettingsPress]);

  const animateSettingsScaleDown = useCallback((scaleValue: number = 0.9) => {
    if (!reduceMotion) {
      Animated.spring(settingsScaleAnim, {
        toValue: scaleValue,
        tension: 300,
        friction: 20,
        useNativeDriver: true
      }).start();
    }
  }, [reduceMotion, settingsScaleAnim]);

  const animateSettingsScaleUp = useCallback((velocity: number = 0) => {
    if (!reduceMotion) {
      Animated.spring(settingsScaleAnim, {
        toValue: 1,
        tension: 200,
        friction: 15,
        velocity,
        useNativeDriver: true
      }).start();
    }
  }, [reduceMotion, settingsScaleAnim]);

  const tapGesture = useMemo(() => Gesture.Tap()
    .maxDuration(200)
    .maxDistance(10)
    .enabled(!!onAction)
    .onBegin(() => {
      runOnJS(animateScaleDown)(0.9);
    })
    .onFinalize((_, success) => {
      if (success) {
        runOnJS(handleTapSuccess)();
        runOnJS(animateScaleUp)(-0.5);
      } else {
        runOnJS(animateScaleUp)(0);
      }
    }), [onAction, animateScaleDown, animateScaleUp, handleTapSuccess]);

  const settingsTapGesture = useMemo(() => Gesture.Tap()
    .maxDuration(200)
    .maxDistance(10)
    .enabled(!!onSettingsPress)
    .onBegin(() => {
      runOnJS(animateSettingsScaleDown)(0.9);
    })
    .onFinalize((_, success) => {
      if (success) {
        runOnJS(handleSettingsTap)();
        runOnJS(animateSettingsScaleUp)(-0.5);
      } else {
        runOnJS(animateSettingsScaleUp)(0);
      }
    }), [onSettingsPress, animateSettingsScaleDown, animateSettingsScaleUp, handleSettingsTap]);

  // Determine layout mode
  const isCenteredMode = centered || showSettingsIcon;
  const hasRight = isCenteredMode && rightContent != null;
  const hasActionIcon = onAction && actionIcon;

  return (
    <View
      testID={measures ? 'hud-header' : undefined}
      style={[
        styles.hudHeader,
        showSettingsIcon && styles.hudHeaderWithSettings,
        hasRight && styles.hudHeaderWithRight,
      ]}
      // A right-slot header is padded to 44pt (the margins cancel it) so the control's
      // hitSlop stays inside the header's bounds; box-none keeps the padding from taking
      // touches meant for the blocks above and below.
      pointerEvents={hasRight ? 'box-none' : undefined}
      onLayout={measures ? (e) => setHeaderWidth(e.nativeEvent.layout.width) : undefined}
    >
      <View style={styles.hudLines}>
        <View style={styles.hudLine} />
      </View>
      <Text
        testID={measures ? 'hud-header-label' : undefined}
        style={styles.hudLabel}
        accessibilityLabel={labelAccessibilityLabel}
        // With a control on the line, the label stops growing at 2.4x so the chevron
        // always fits beside it (iOS AX4/AX5 on an SE-width screen).
        maxFontSizeMultiplier={hasRight ? RIGHT_SLOT_LABEL_MAX_SCALE : undefined}
        onLayout={
          measures ? (e) => setLabelEnd(e.nativeEvent.layout.x + e.nativeEvent.layout.width) : undefined
        }
      >
        {label}
      </Text>
      {isCenteredMode && (
        <View style={styles.hudLines}>
          <View style={styles.hudLine} />
        </View>
      )}
      {hasRight && (
        <View style={styles.rightSlot} pointerEvents="box-none">
          {rightContent}
        </View>
      )}
      {hasActionIcon && !isCenteredMode && (
        <GestureDetector gesture={tapGesture}>
          <Animated.View
            style={[
              styles.hudIconSlot,
              !reduceMotion && { transform: [{ scale: scaleAnim }] }
            ]}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={accessibilityHint}
          >
            <Ionicons
              name={actionIcon as any}
              size={22}
              color="rgba(176,114,187,0.7)"
            />
          </Animated.View>
        </GestureDetector>
      )}
      {showSettingsIcon && (
        <GestureDetector gesture={settingsTapGesture}>
          <Animated.View
            style={[
              styles.settingsIconSlot,
              !reduceMotion && { transform: [{ scale: settingsScaleAnim }] }
            ]}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            accessibilityHint="Navigate to settings"
          >
            <Ionicons
              name="settings-outline"
              size={22}
              color="rgba(176,114,187,0.7)"
            />
          </Animated.View>
        </GestureDetector>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hudHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    backgroundColor: 'transparent',
  },
  hudHeaderWithSettings: {
    position: 'relative',
  },
  // 44pt touchable height for the right-slot control; margins cancel the padding.
  hudHeaderWithRight: {
    paddingVertical: RIGHT_SLOT_TOUCH_PAD,
    marginTop: -RIGHT_SLOT_TOUCH_PAD,
    marginBottom: 16 - RIGHT_SLOT_TOUCH_PAD,
  },
  hudLines: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 12,
    backgroundColor: 'transparent',
  },
  hudLine: {
    flex: 1,
    height: 1,
    backgroundColor: 'rgba(176,114,187,0.2)',
  },
  hudLabel: {
    fontSize: 11,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    letterSpacing: 3,
    color: '#B072BB',
    backgroundColor: 'transparent',
  },
  hudIconSlot: {
    marginLeft: 12,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  rightSlot: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    paddingLeft: 8,
    backgroundColor: '#0A0A0A',
  },
  settingsIconSlot: {
    position: 'absolute',
    right: 0,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0A0A0A',
  },
});
