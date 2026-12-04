import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Line, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';

const PURP = Colors.dark.purp;
const NAME = Colors.dark.textPrimary;

// Both panels share one 300 x 88 coordinate space so players sit in the same
// spots in each; the SVG scales to whatever width the row gives it.
const VB_W = 300;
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

const ACCESSIBILITY_LABEL =
  'Diagram: in Direct, losers pay winners directly. In Banker, everyone pays or is paid by the banker.';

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

function Panel({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.caption}>{caption}</Text>
      <View style={styles.diagram}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${VB_W} ${VB_H}`}>
          {children}
        </Svg>
      </View>
    </View>
  );
}

const LEFT_EDGE = LEFT_X + NODE_W + GAP;
const RIGHT_EDGE = RIGHT_X - GAP;

/** Static diagram: the same four-player table settled Direct, then through a Banker. */
export default function SettlementModesVisual() {
  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityRole="image"
      accessibilityLabel={ACCESSIBILITY_LABEL}
    >
      <Panel caption="Direct">
        <Node x={LEFT_X} cy={ROW_TOP_Y} name="Riley" />
        <Node x={LEFT_X} cy={ROW_BOTTOM_Y} name="Casey" />
        <Node x={RIGHT_X} cy={ROW_TOP_Y} name="Alex" />
        <Node x={RIGHT_X} cy={ROW_BOTTOM_Y} name="Jordan" />
        <Arrow x1={LEFT_EDGE} y1={ROW_TOP_Y} x2={RIGHT_EDGE} y2={ROW_TOP_Y} />
        <Arrow x1={LEFT_EDGE} y1={ROW_BOTTOM_Y} x2={RIGHT_EDGE} y2={ROW_BOTTOM_Y} />
      </Panel>

      <View style={styles.divider} />

      <Panel caption="Banker">
        <Node x={LEFT_X} cy={ROW_TOP_Y} name="Riley" />
        <Node x={LEFT_X} cy={ROW_BOTTOM_Y} name="Casey" />
        <Node x={RIGHT_X} cy={ROW_TOP_Y} name="Alex" />
        <Node x={RIGHT_X} cy={ROW_BOTTOM_Y} name="Jordan" />
        <Node x={BANKER_X} cy={MID_Y} w={BANKER_W} h={BANKER_H} name="Banker" filled />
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
  // ~#A3A3A3 once blended: about 6.9:1 on #1A1A1A, higher on the #0A0A0A panel.
  caption: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.6)',
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  // Capped and centred so a tablet does not stretch the arrows; the aspect
  // ratio keeps the viewBox undistorted at any width.
  diagram: {
    width: '100%',
    maxWidth: 360,
    alignSelf: 'center',
    aspectRatio: VB_W / VB_H,
    backgroundColor: 'transparent',
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(176,114,187,0.1)',
    marginVertical: 12,
  },
});
