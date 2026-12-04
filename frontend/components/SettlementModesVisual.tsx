import React, { useState } from 'react';
import { LayoutChangeEvent, StyleSheet } from 'react-native';
import Svg, { Line, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';

const PURP = Colors.dark.purp;
const NAME = Colors.dark.textPrimary;

// Both panels draw players in one 300 x 88 space (x 0..300, y 0..88) so they sit
// in the same spots in each; the Banker panel's viewBox also reaches LABEL_PAD
// above y=0 for its labels. The SVG scales to whatever width the row gives it. The viewBox
// adds VB_PAD on each side so node strokes centred on x=0 and x=300 are never
// clipped by the scaled edge (bug-637); drawing coordinates stay 0..300.
const VB_W = 300;
const VB_PAD = 2;
const VB_VIEW_W = VB_W + 2 * VB_PAD;
const VB_H = 88;
const NODE_W = 64;
const NODE_H = 26;
const LEFT_X = 0;
const RIGHT_X = VB_W - NODE_W;
const ROW_TOP_Y = 22;
const ROW_BOTTOM_Y = 66;
const MID_Y = 44;
const BANKER_W = 72;
const BANKER_H = 30;
const BANKER_X = (VB_W - BANKER_W) / 2;
const GAP = 4;
const MAX_DRAW_W = 360;
// The Banker panel carries two small labels above its arrows, so its viewBox
// starts LABEL_PAD above y=0 and is that much taller; node coordinates stay put.
const LABEL_PAD = 8;
const BANKER_VB_H = VB_H + LABEL_PAD;
const LABEL_Y = 4;
const LABEL_SIZE = 10;
const LABEL_FILL = 'rgba(255,255,255,0.6)';

export interface DiagramSize {
  width: number;
  height: number;
}

/** Drawing box for a row `available` wide: width capped, height follows the viewBox ratio. */
export function diagramSize(available: number, vbHeight: number = VB_H): DiagramSize {
  const width = Math.max(0, Math.min(available, MAX_DRAW_W));
  return { width, height: (width * vbHeight) / VB_VIEW_W };
}

const ACCESSIBILITY_LABEL =
  "Diagram: in Direct, losers pay winners directly at the end. In Banker, buy-ins go to the banker during the game, and at the end the banker pays each player's cash-out.";

interface NodeProps {
  x: number;
  cy: number;
  w?: number;
  h?: number;
  name: string;
  filled?: boolean;
}

function Node({ x, cy, w = NODE_W, h = NODE_H, name, filled }: NodeProps) {
  return (
    <>
      <Rect
        x={x}
        y={cy - h / 2}
        width={w}
        height={h}
        rx={h / 2}
        fill={filled ? 'rgba(176,114,187,0.28)' : 'rgba(176,114,187,0.12)'}
        stroke={PURP}
        strokeWidth={1.5}
      />
      <SvgText
        x={x + w / 2}
        y={cy + 4.5}
        fontSize={13}
        fontWeight="600"
        fill={NAME}
        textAnchor="middle"
      >
        {name}
      </SvgText>
    </>
  );
}

interface ArrowProps {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** A line with a filled triangular head at (x2, y2). */
function Arrow({ x1, y1, x2, y2 }: ArrowProps) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const len = 8;
  const spread = 0.45;
  const p1 = `${x2},${y2}`;
  const p2 = `${x2 - len * Math.cos(angle - spread)},${y2 - len * Math.sin(angle - spread)}`;
  const p3 = `${x2 - len * Math.cos(angle + spread)},${y2 - len * Math.sin(angle + spread)}`;
  // Stop the shaft inside the head so the tip stays sharp.
  const shaftEndX = x2 - 5 * Math.cos(angle);
  const shaftEndY = y2 - 5 * Math.sin(angle);
  return (
    <>
      <Line
        x1={x1}
        y1={y1}
        x2={shaftEndX}
        y2={shaftEndY}
        stroke={PURP}
        strokeWidth={1.75}
        strokeLinecap="round"
      />
      <Polygon points={`${p1} ${p2} ${p3}`} fill={PURP} />
    </>
  );
}

function Panel({
  caption,
  size,
  minY = 0,
  vbHeight = VB_H,
  children,
}: {
  caption: string;
  size: DiagramSize;
  minY?: number;
  vbHeight?: number;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.panel}>
      <Text style={styles.caption}>{caption}</Text>
      {size.width > 0 && (
        <View style={[styles.diagram, size]}>
          <Svg width={size.width} height={size.height} viewBox={`${-VB_PAD} ${minY} ${VB_VIEW_W} ${vbHeight}`}>
            {children}
          </Svg>
        </View>
      )}
    </View>
  );
}

const LEFT_EDGE = LEFT_X + NODE_W + GAP;
const RIGHT_EDGE = RIGHT_X - GAP;

/** Static diagram: the same four-player table settled Direct, then through a Banker. */
export default function SettlementModesVisual() {
  const [available, setAvailable] = useState(0);
  const size = diagramSize(available);
  const bankerSize = diagramSize(available, BANKER_VB_H);
  const onLayout = (e: LayoutChangeEvent) => setAvailable(e.nativeEvent.layout.width);

  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityRole="image"
      accessibilityLabel={ACCESSIBILITY_LABEL}
    >
      <View style={styles.measure} onLayout={onLayout} />
      <Panel caption="Direct" size={size}>
        <Node x={LEFT_X} cy={ROW_TOP_Y} name="Riley" />
        <Node x={LEFT_X} cy={ROW_BOTTOM_Y} name="Casey" />
        <Node x={RIGHT_X} cy={ROW_TOP_Y} name="Alex" />
        <Node x={RIGHT_X} cy={ROW_BOTTOM_Y} name="Jordan" />
        <Arrow x1={LEFT_EDGE} y1={ROW_TOP_Y} x2={RIGHT_EDGE} y2={ROW_TOP_Y} />
        <Arrow x1={LEFT_EDGE} y1={ROW_BOTTOM_Y} x2={RIGHT_EDGE} y2={ROW_BOTTOM_Y} />
      </Panel>

      <View style={styles.divider} />

      <Panel caption="Banker" size={bankerSize} minY={-LABEL_PAD} vbHeight={BANKER_VB_H}>
        <Node x={LEFT_X} cy={ROW_TOP_Y} name="Riley" />
        <Node x={LEFT_X} cy={ROW_BOTTOM_Y} name="Casey" />
        <Node x={RIGHT_X} cy={ROW_TOP_Y} name="Alex" />
        <Node x={RIGHT_X} cy={ROW_BOTTOM_Y} name="Jordan" />
        <Node x={BANKER_X} cy={MID_Y} w={BANKER_W} h={BANKER_H} name="Banker" filled />
        <SvgText
          x={(LEFT_EDGE + BANKER_X - GAP) / 2}
          y={LABEL_Y}
          fontSize={LABEL_SIZE}
          fill={LABEL_FILL}
          textAnchor="middle"
        >
          Buy-ins
        </SvgText>
        <SvgText
          x={(BANKER_X + BANKER_W + GAP + RIGHT_EDGE) / 2}
          y={LABEL_Y}
          fontSize={LABEL_SIZE}
          fill={LABEL_FILL}
          textAnchor="middle"
        >
          Cash-outs
        </SvgText>
        <Arrow x1={LEFT_EDGE} y1={ROW_TOP_Y} x2={BANKER_X - GAP} y2={MID_Y - 6} />
        <Arrow x1={LEFT_EDGE} y1={ROW_BOTTOM_Y} x2={BANKER_X - GAP} y2={MID_Y + 6} />
        <Arrow x1={BANKER_X + BANKER_W + GAP} y1={MID_Y - 6} x2={RIGHT_EDGE} y2={ROW_TOP_Y} />
        <Arrow x1={BANKER_X + BANKER_W + GAP} y1={MID_Y + 6} x2={RIGHT_EDGE} y2={ROW_BOTTOM_Y} />
      </Panel>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#0A0A0A',
  },
  panel: {
    backgroundColor: 'transparent',
  },
  // Zero-height strip spanning the content width, only there to be measured.
  measure: {
    height: 0,
    width: '100%',
    backgroundColor: 'transparent',
  },
  // ~#A3A3A3 once blended: about 6.9:1 on #1A1A1A, higher on the #0A0A0A panel.
  caption: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.6)',
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  // Explicit width/height come from diagramSize (capped, viewBox ratio), so the
  // panel is exactly as tall as the drawing; centred when the cap applies.
  diagram: {
    alignSelf: 'center',
    backgroundColor: 'transparent',
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(176,114,187,0.1)',
    marginVertical: 12,
  },
});
