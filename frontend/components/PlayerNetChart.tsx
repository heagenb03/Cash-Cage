import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Defs, FeGaussianBlur, Filter, Path } from 'react-native-svg';

import NetOverTimeChart from '@/components/NetOverTimeChart';
import ProTag from '@/components/ProTag';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { useCurrency } from '@/contexts/CurrencyContext';
import { formatMonthYear, formatShortDate } from '@/utils/formatUtils';
import {
  CHART_RANGES,
  ChartRange,
  gameIndexAtX,
  gameX,
  PAD,
  RANGE_BUTTON_LABEL,
  samplePoints,
  windowRows,
  windowSpanCaption,
  windowSpanSpoken,
  windowRunningNet,
  X_INSET_RIGHT,
  yScale,
} from '@/utils/netChart';
import type { StatAccess } from '@/utils/statGate';
import { outcomeOf, PlayerGameRow } from '@/utils/tableStats';
import { shouldHideRepeatedDate } from '@/utils/gameName';

const CHART_HEIGHT = 180;
const MUTED = Colors.dark.textMuted;

type Props = {
  rows: PlayerGameRow[];
  width: number;
  now?: Date;
  access?: StatAccess;
  onLockedPress?: () => void;
  /** The player's name. When set, it heads the block on the left and the net moves to the right of the same row. */
  title?: string;
};

/**
 * Head row: the net alone, or (with a title) the name on the left and the net on the right.
 * The name truncates; the net never shrinks. A trial user's ProTag sits after the name.
 */
function HeadRow({
  title,
  netText,
  color,
  tagged,
}: {
  title?: string;
  netText: string;
  color: string;
  tagged?: boolean;
}) {
  if (title == null) {
    return (
      <View style={styles.headRow}>
        <Text style={[styles.headline, { color }]}>{netText}</Text>
      </View>
    );
  }
  return (
    <View style={styles.headRow}>
      <Text style={styles.title} numberOfLines={1}>
        {title}
      </Text>
      {tagged && <ProTag />}
      <Text style={[styles.headline, styles.net, { color }]}>{netText}</Text>
    </View>
  );
}

const RANGE_ROW_HEIGHT = 44;
const BLUR_STD = 16;

const outcomeColor = (net: number): string => {
  const o = outcomeOf(net);
  return o === 'up' ? Colors.dark.statUp : o === 'down' ? Colors.dark.statDown : Colors.dark.text;
};

/** Draggable net-over-time block: headline, readout, chart, range buttons. rows are oldest first. */
export default function PlayerNetChart({ rows, width, now, access = 'open', onLockedPress, title }: Props) {
  const { formatAmount } = useCurrency();
  const [range, setRange] = useState<ChartRange>('all');
  // Selection is keyed on the game id, so it survives a range switch while that game is still in the window.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const panActiveRef = useRef(false);
  const nowRef = useRef<Date>(now ?? new Date());
  const clock = now ?? nowRef.current;

  // If the chosen range has no games (rows changed under it), show all games.
  const effectiveRange: ChartRange =
    range !== 'all' && windowRows(rows, range, clock).length === 0 ? 'all' : range;
  const win = useMemo(() => windowRows(rows, effectiveRange, clock), [rows, effectiveRange, clock]);
  const points = useMemo(() => windowRunningNet(win), [win]);
  const n = win.length;

  // One coordinate system: the SVG is the full width, games lay out over innerWidth.
  const innerWidth = Math.max(width - X_INSET_RIGHT, 1);

  const apply = useCallback((id: string | null) => {
    selectedRef.current = id;
    setSelectedId(id);
  }, []);

  // A selected game that left the window (range switch, or its row removed) is cleared for real,
  // so the next tap selects and the old id cannot reappear if its row returns.
  useEffect(() => {
    const id = selectedRef.current;
    if (id != null && !win.some((r) => r.gameId === id)) apply(null);
  }, [win, apply]);

  const gesture = useMemo(() => {
    const live = () => selectedRef.current != null && win.some((r) => r.gameId === selectedRef.current);
    const select = (x: number) => {
      if (n === 0) return;
      const id = win[gameIndexAtX(x, innerWidth, n)].gameId;
      if (id !== selectedRef.current) apply(id);
    };
    const pan = Gesture.Pan()
      .runOnJS(true)
      .activeOffsetX([-8, 8])
      .failOffsetY([-12, 12])
      .onStart((e) => {
        panActiveRef.current = true;
        select(e.x);
      })
      .onUpdate((e) => select(e.x))
      .onFinalize(() => {
        // RNGH finalizes the pan even when it never activated (a plain tap).
        if (!panActiveRef.current) return;
        panActiveRef.current = false;
        apply(null);
      });
    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(10)
      .onEnd((e) => {
        if (n === 0) return;
        const id = win[gameIndexAtX(e.x, innerWidth, n)].gameId;
        // Any tap while a selection exists clears it; re-tapping the same game is impractical at 100 games.
        apply(live() ? null : id);
      });
    return Gesture.Race(pan, tap);
  }, [n, innerWidth, apply, win]);

  if (rows.length === 0) return null;

  const signed = (v: number): string => (v > 0 ? `+${formatAmount(v)}` : formatAmount(v));
  const selIndex = selectedId == null ? -1 : win.findIndex((r) => r.gameId === selectedId);
  const sel = selIndex < 0 ? null : selIndex;
  const shown = sel != null ? points[sel] : points[n - 1];
  const row = sel != null ? win[sel] : null;

  if (access === 'locked') {
    const allTotal = windowRunningNet(rows)[rows.length - 1];
    return (
      <LockedChart
        total={allTotal}
        width={width}
        showRangeSpacer={rows.length >= 1}
        signedText={signed(allTotal)}
        onPress={onLockedPress}
        title={title}
      />
    );
  }

  const total = points[n - 1];
  const a11yBase =
    n === 1
      ? `Net over time, 1 game, ${formatMonthYear(win[0].date)}, ${signed(total)}`
      : `Net over time, ${n} games, ${windowSpanSpoken(win)}, ending ${signed(total)}`;
  const a11y = access === 'tagged' ? `${a11yBase}, Pro` : a11yBase;

  // The pin survives the switch when its game is in the new window; the effect above clears it otherwise.
  const changeRange = (r: ChartRange) => setRange(r);

  return (
    <View style={styles.block}>
      {access === 'tagged' && title == null && (
        <View style={styles.tag} pointerEvents="none">
          <ProTag />
        </View>
      )}
      <HeadRow title={title} netText={signed(shown)} color={outcomeColor(shown)} tagged={access === 'tagged'} />
      <View style={styles.readoutRow} testID="net-readout">
        {row ? (
          <>
            {!shouldHideRepeatedDate(row.gameName, row.date) && (
              <Text style={styles.readoutFixed}>{`${formatShortDate(row.date)} · `}</Text>
            )}
            <Text style={styles.readoutName} numberOfLines={1}>
              {row.gameName}
            </Text>
            <Text style={[styles.readoutAmount, { color: outcomeColor(row.net) }]}>{signed(row.net)}</Text>
          </>
        ) : (
          <>
            <Text style={[styles.caption, { flex: 1 }]} numberOfLines={1}>{windowSpanCaption(win)}</Text>
            <Text style={styles.caption} numberOfLines={1}>{`${n} ${n === 1 ? 'game' : 'games'}`}</Text>
          </>
        )}
      </View>
      <View style={styles.chartRow}>
        <GestureDetector gesture={gesture}>
          <View
            style={{ width, height: CHART_HEIGHT, backgroundColor: 'transparent' }}
            accessible
            accessibilityLabel={a11y}
          >
            <NetOverTimeChart
              points={points}
              width={width}
              height={CHART_HEIGHT}
              selectedIndex={sel}
            />
          </View>
        </GestureDetector>
      </View>
      {rows.length >= 1 && (
        <View style={styles.rangeRow}>
          {CHART_RANGES.map((r) => {
            const disabled = windowRows(rows, r, clock).length === 0;
            const active = r === effectiveRange;
            return (
              <Pressable
                key={r}
                accessibilityRole="button"
                accessibilityState={{ selected: active, disabled }}
                disabled={disabled}
                onPress={() => changeRange(r)}
                style={[styles.rangeBtn, disabled && styles.rangeBtnOff]}
              >
                <Text style={[styles.rangeText, active && styles.rangeTextActive]}>
                  {RANGE_BUTTON_LABEL[r]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

type LockedProps = {
  total: number;
  width: number;
  showRangeSpacer: boolean;
  signedText: string;
  onPress?: () => void;
  title?: string;
};

/** Locked Pro chart: the real headline over a blurred, fixed sample line behind a lock badge. */
function LockedChart({ total, width, showRangeSpacer, signedText, onPress, title }: LockedProps) {
  const color = outcomeColor(total);
  const sample = samplePoints(total >= 0);
  const n = sample.length;
  const innerWidth = Math.max(width - X_INSET_RIGHT, 1);
  const { yOf } = yScale(sample, CHART_HEIGHT, PAD);
  const d = [
    `M0 ${yOf(0).toFixed(2)}`,
    ...sample.map((v, i) => `L${gameX(i, innerWidth, n).toFixed(2)} ${yOf(v).toFixed(2)}`),
  ].join(' ');

  return (
    <View style={styles.block}>
      <HeadRow title={title} netText={signedText} color={color} />
      <View style={styles.readoutRow} testID="net-readout" />
      <View style={styles.chartRow}>
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel="Net over time chart, Pro stat"
          accessibilityHint="Double-tap to see Pro"
          style={{ width, height: CHART_HEIGHT, backgroundColor: 'transparent' }}
          testID="locked-plot"
        >
          <Svg width={width} height={CHART_HEIGHT}>
            <Defs>
              <Filter id="lockedBlur" filterUnits="userSpaceOnUse" x={0} y={0} width={width} height={CHART_HEIGHT}>
                <FeGaussianBlur in="SourceGraphic" stdDeviation={BLUR_STD} result="blurA" />
                <FeGaussianBlur in="blurA" stdDeviation={BLUR_STD} />
              </Filter>
            </Defs>
            <Path
              d={d}
              stroke={color}
              strokeOpacity={0.55}
              strokeWidth={8}
              fill="none"
              strokeLinejoin="round"
              strokeLinecap="round"
              filter="url(#lockedBlur)"
            />
          </Svg>
          <View style={styles.badgeWrap} pointerEvents="none">
            <View style={styles.badge}>
              <Ionicons name="lock-closed" size={20} color="rgba(235,235,235,0.8)" />
            </View>
          </View>
        </Pressable>
      </View>
      {showRangeSpacer && <View style={styles.rangeSpacer} testID="locked-range-spacer" />}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { backgroundColor: 'transparent' },
  tag: { position: 'absolute', top: 0, right: 0, zIndex: 1, backgroundColor: 'transparent' },
  badgeWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  badge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(10,10,10,0.85)',
    borderWidth: 1,
    borderColor: '#2A2A2A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rangeSpacer: { marginTop: 4, height: RANGE_ROW_HEIGHT, backgroundColor: 'transparent' },
  headRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, backgroundColor: 'transparent' },
  headline: { fontSize: 28, fontWeight: 'bold' },
  // Heagen's pick 1A (2026-12-06): name and net at the same 28pt bold, one row.
  // Shrinks (truncates) but never grows, so a trial ProTag sits right after the name, not against the net.
  title: { flexShrink: 1, fontSize: 28, fontWeight: 'bold', color: Colors.dark.textPrimary },
  net: { flexShrink: 0, marginLeft: 'auto' },
  caption: { fontSize: 13, color: MUTED },
  // Always mounted at a fixed height so the plot never shifts when a game is selected.
  readoutRow: { flexDirection: 'row', alignItems: 'center', height: 18, marginTop: 2, backgroundColor: 'transparent' },
  readoutFixed: { fontSize: 13, color: 'rgba(255,255,255,0.8)', flexShrink: 0 },
  readoutAmount: { fontSize: 13, color: 'rgba(255,255,255,0.8)', flexShrink: 0, marginLeft: 8 },
  readoutName: { fontSize: 13, color: 'rgba(255,255,255,0.8)', flex: 1 },
  chartRow: { marginTop: 8, backgroundColor: 'transparent' },
  rangeRow: { flexDirection: 'row', justifyContent: 'center', gap: 20, marginTop: 4, backgroundColor: 'transparent' },
  // Text-only buttons; min 44x44 keeps the tap target without a pill ("All" alone is ~20pt wide).
  rangeBtn: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  rangeBtnOff: { opacity: 0.35 },
  rangeText: { fontSize: 13, color: MUTED },
  rangeTextActive: { color: Colors.dark.purp, fontWeight: '600' },
});
