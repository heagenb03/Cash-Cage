import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { Text, View } from '@/components/Themed';
import { useReduceMotion } from '@/hooks/useReduceMotion';

// The active-game screen's own section header. Not the shared components/HudSectionHeader.
/** Width of the 32pt action slot plus the 12pt gap that keeps the trigger's 8pt hitSlop off it. */
const ACTION_RESERVE = 32 + 12;

export default function ActiveHudSectionHeader({ label, onAction, actionIcon, accessibilityLabel, accessibilityHint, right }: { label: string; onAction?: () => void; actionIcon?: string; accessibilityLabel?: string; accessibilityHint?: string; right?: (space: number | null) => React.ReactNode }) {
  const [headerWidth, setHeaderWidth] = useState<number | null>(null);
  const [labelWidth, setLabelWidth] = useState<number | null>(null);
  const hasAction = !!(onAction && actionIcon);
  // Room right of the centered label: half the free width, less the add slot when present.
  const space =
    headerWidth == null || labelWidth == null
      ? null
      : (headerWidth - labelWidth) / 2 - (hasAction ? ACTION_RESERVE : 0);
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const reduceMotion = useReduceMotion();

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

  return (
    <View
      style={styles.hudHeader}
      testID="active-hud-header"
      onLayout={(e) => setHeaderWidth(e.nativeEvent.layout.width)}
    >
      <View style={styles.hudLines}>
        <View style={styles.hudLine} />
      </View>
      <Text
        style={styles.hudLabel}
        testID="active-hud-label"
        onLayout={(e) => setLabelWidth(e.nativeEvent.layout.width)}
      >
        {label}
      </Text>
      {right ? (
        <View style={[styles.hudRightSlot, { right: hasAction ? ACTION_RESERVE : 0 }]}>
          {right(space)}
        </View>
      ) : null}
      {onAction && actionIcon && (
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
    </View>
  );
}

const styles = StyleSheet.create({
  hudHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    backgroundColor: 'transparent',
  },
  hudLines: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  hudLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#2A2A2A',
  },
  hudLabel: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#B072BB',
    textTransform: 'uppercase',
    letterSpacing: 3,
    paddingHorizontal: 10,
    backgroundColor: '#0A0A0A',
    zIndex: 1,
  },
  hudRightSlot: {
    position: 'absolute',
    paddingLeft: 8,
    alignItems: 'flex-end',
    justifyContent: 'center',
    zIndex: 2,
    backgroundColor: '#0A0A0A',
  },
  hudIconSlot: {
    position: 'absolute',
    right: 0,
    width: 32,
    alignItems: 'flex-end',
    justifyContent: 'center',
    zIndex: 2,
    backgroundColor: '#0A0A0A',
  },
});
