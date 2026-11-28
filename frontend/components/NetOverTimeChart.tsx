import React from 'react';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import Colors from '@/constants/Colors';

const PAD = 6;
const BASELINE = '#8A8A8A';

type Props = { points: number[]; width: number; height: number };

/** Running-net line chart. `points` is PlayerStats.runningNet. */
export default function NetOverTimeChart({ points, width, height }: Props) {
  if (points.length === 0) return null;

  const { success, danger } = Colors.dark;
  const color = points[points.length - 1] >= 0 ? success : danger;

  const min = Math.min(0, ...points);
  const max = Math.max(0, ...points);
  const range = max - min || 1;
  const innerW = Math.max(width - PAD * 2, 1);
  const innerH = Math.max(height - PAD * 2, 1);
  const yOf = (v: number) => PAD + (1 - (v - min) / range) * innerH;
  const zeroY = yOf(0);

  const baseline = (
    <Line x1={PAD} y1={zeroY} x2={width - PAD} y2={zeroY} stroke={BASELINE} strokeWidth={1} />
  );

  if (points.length === 1) {
    return (
      <Svg width={width} height={height}>
        {baseline}
        <Circle cx={width / 2} cy={yOf(points[0])} r={4} fill={color} />
      </Svg>
    );
  }

  const step = innerW / (points.length - 1);
  const d = points
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${(PAD + i * step).toFixed(2)} ${yOf(v).toFixed(2)}`)
    .join(' ');

  return (
    <Svg width={width} height={height}>
      {baseline}
      <Path d={d} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}
