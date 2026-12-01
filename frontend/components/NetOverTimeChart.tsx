import React from 'react';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import Colors from '@/constants/Colors';
import { gameX, PAD, X_INSET_RIGHT, yScale } from '@/utils/netChart';

const BASELINE = '#8A8A8A';
const CURSOR = 'rgba(255,255,255,0.35)';

type Props = {
  points: number[];
  /** SVG width. Games are laid out over `width - X_INSET_RIGHT` (the inner width) so the last dot is not clipped. */
  width: number;
  height: number;
  selectedIndex: number | null;
};

/** Running-net line chart. `points` is windowRunningNet output (per game, no anchor). */
export default function NetOverTimeChart({ points, width, height, selectedIndex }: Props) {
  const n = points.length;
  if (n === 0) return null;

  const { statUp, statDown } = Colors.dark;
  const color = points[n - 1] >= 0 ? statUp : statDown;

  const innerWidth = Math.max(width - X_INSET_RIGHT, 1);
  const { yOf } = yScale(points, height, PAD);
  const zeroY = yOf(0);

  const d = [
    `M0 ${zeroY.toFixed(2)}`,
    ...points.map((v, i) => `L${gameX(i, innerWidth, n).toFixed(2)} ${yOf(v).toFixed(2)}`),
  ].join(' ');

  const selected = selectedIndex != null && selectedIndex >= 0 && selectedIndex < n;

  return (
    <Svg width={width} height={height}>
      <Line x1={0} y1={zeroY} x2={innerWidth} y2={zeroY} stroke={BASELINE} strokeWidth={1} />
      <Path d={d} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      {n === 1 && <Circle cx={gameX(0, innerWidth, 1)} cy={yOf(points[0])} r={4} fill={color} />}
      {selected && (
        <>
          <Line
            x1={gameX(selectedIndex!, innerWidth, n)}
            y1={0}
            x2={gameX(selectedIndex!, innerWidth, n)}
            y2={height}
            stroke={CURSOR}
            strokeWidth={1}
          />
          <Circle
            cx={gameX(selectedIndex!, innerWidth, n)}
            cy={yOf(points[selectedIndex!])}
            r={4}
            fill={color}
          />
        </>
      )}
    </Svg>
  );
}
