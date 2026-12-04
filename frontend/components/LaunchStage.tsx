import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { ClipPath, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { useLaunchSequence } from '@/hooks/useLaunchSequence';
import { endLaunch, useLaunchReady } from '@/services/launchStage';
import {
  BAR_DARK,
  BAR_LIGHT,
  BAR_SHADE_MAX,
  BARS,
  BOUNCE_FRACTION,
  BOUNCE_MS,
  FALL_MS,
  HOLE_PATH,
  LAUNCH_BG,
  LOGO_CENTER,
  MID_FADE_MS,
  REDUCED_FADE_MS,
  RIM_GRADIENT,
  RIM_PATH,
  WINDOW_CLEAR_MS,
  ZOOM_MS,
  ZOOM_SCALE,
  barStartY,
  logoScale,
  type LaunchBar,
} from '@/utils/launchAnimation';

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedG = Animated.createAnimatedComponent(G);

const OUTSIDE_PATH = `M-20000,-20000H20000V20000H-20000Z${HOLE_PATH}`;
const RIM_WITH_HOLE = `${RIM_PATH}${HOLE_PATH}`;

type BarProps = { bar: LaunchBar; reduced: boolean; ending: boolean };

function BarLayer({ bar, reduced, ending }: BarProps) {
  const progress = useSharedValue(reduced ? 1 : 0);
  const opacity = useSharedValue(1);

  useEffect(() => {
    if (reduced) return;
    progress.value = withDelay(
      bar.delayMs,
      withSequence(
        withTiming(1, { duration: FALL_MS, easing: Easing.in(Easing.quad) }),
        withTiming(1 - BOUNCE_FRACTION, { duration: BOUNCE_MS, easing: Easing.out(Easing.quad) }),
        withTiming(1, { duration: BOUNCE_MS, easing: Easing.in(Easing.quad) }),
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (ending && !reduced && bar.key === 'mid') {
      opacity.value = withTiming(0, { duration: MID_FADE_MS });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ending]);

  const startY = barStartY(bar);
  const rectProps = useAnimatedProps(() => ({
    y: startY + (bar.y - startY) * progress.value,
  }));
  const groupProps = useAnimatedProps(() => ({ opacity: opacity.value }));

  return (
    <AnimatedG animatedProps={groupProps}>
      <AnimatedRect
        x={bar.x}
        width={bar.w}
        height={bar.h}
        fill="url(#barH)"
        animatedProps={rectProps}
      />
      <AnimatedRect
        x={bar.x}
        width={bar.w}
        height={bar.h}
        fill="url(#barV)"
        animatedProps={rectProps}
      />
    </AnimatedG>
  );
}

type StageProps = { reduced: boolean; ending: boolean; onLayout: () => void };
type Size = { width: number; height: number };

function Stage({ reduced, ending, onLayout }: StageProps) {
  // Sized from the stage view's own layout so the Svg always covers it. Until
  // the first layout the root carries LAUNCH_BG so the stage is opaque.
  const [size, setSize] = useState<Size | null>(null);
  const scale = useSharedValue(1);
  const fade = useSharedValue(1);
  const windowFill = useSharedValue(1);

  useEffect(() => {
    if (!ending) return;
    if (reduced) {
      fade.value = withTiming(0, { duration: REDUCED_FADE_MS });
      return;
    }
    scale.value = withTiming(ZOOM_SCALE, { duration: ZOOM_MS, easing: Easing.in(Easing.cubic) });
    windowFill.value = withTiming(0, { duration: WINDOW_CLEAR_MS });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ending]);

  const viewStyle = useAnimatedStyle(() => ({
    opacity: fade.value,
    transform: [{ scale: scale.value }],
  }));
  const windowProps = useAnimatedProps(() => ({ fillOpacity: windowFill.value }));

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent?.layout ?? ({} as Partial<Size>);
      if (width && height) {
        setSize((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
      }
      onLayout();
    },
    [onLayout],
  );

  const s = logoScale();
  const transform = size
    ? `translate(${size.width / 2} ${size.height / 2}) scale(${s}) translate(${-LOGO_CENTER.x} ${-LOGO_CENTER.y})`
    : undefined;

  return (
    <Animated.View
      testID="launch-stage"
      style={[StyleSheet.absoluteFill, !size && styles.opaque, viewStyle]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={handleLayout}
    >
      {size && (
      <Svg width={size.width} height={size.height}>
          <Defs>
            <ClipPath id="hole">
              <Path d={HOLE_PATH} />
            </ClipPath>
            <LinearGradient
              id="rim"
              gradientUnits="userSpaceOnUse"
              x1={RIM_GRADIENT.x1}
              y1={RIM_GRADIENT.y1}
              x2={RIM_GRADIENT.x2}
              y2={RIM_GRADIENT.y2}
            >
              {RIM_GRADIENT.stops.map(([offset, color]) => (
                <Stop key={offset} offset={offset} stopColor={color} />
              ))}
            </LinearGradient>
            <LinearGradient id="barH" x1="0" y1="0" x2="1" y2="0">
              <Stop offset={0} stopColor={BAR_LIGHT} />
              <Stop offset={1} stopColor={BAR_DARK} />
            </LinearGradient>
            <LinearGradient id="barV" x1="0" y1="0" x2="0" y2="1">
              <Stop offset={0} stopColor="#000000" stopOpacity={0} />
              <Stop offset={1} stopColor="#000000" stopOpacity={BAR_SHADE_MAX} />
            </LinearGradient>
          </Defs>
          <G transform={transform}>
            <Path d={OUTSIDE_PATH} fill={LAUNCH_BG} fillRule="evenodd" />
            <AnimatedPath d={HOLE_PATH} fill={LAUNCH_BG} animatedProps={windowProps} />
            <G clipPath="url(#hole)">
              {BARS.map((b) => (
                <BarLayer key={b.key} bar={b} reduced={reduced} ending={ending} />
              ))}
            </G>
            <Path d={RIM_WITH_HOLE} fill="url(#rim)" fillRule="evenodd" />
          </G>
        </Svg>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  opaque: { backgroundColor: LAUNCH_BG },
});

export default function LaunchStage() {
  const ready = useLaunchReady();
  const { phase, reduced } = useLaunchSequence({ ready });
  const hidden = useRef(false);

  const handleLayout = useCallback(() => {
    if (hidden.current) return;
    hidden.current = true;
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  useEffect(() => {
    if (phase === 'done') endLaunch();
  }, [phase]);

  if (phase === 'pending' || phase === 'done') {
    return null;
  }

  return (
    <Stage
      reduced={reduced === true}
      ending={phase === 'ending'}
      onLayout={handleLayout}
    />
  );
}
