import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import NetOverTimeChart from '@/components/NetOverTimeChart';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { useCurrency } from '@/contexts/CurrencyContext';
import { formatMonthYear, formatShortDate } from '@/utils/formatUtils';
import {
  axisSameYear,
  CHART_RANGES,
  ChartRange,
  formatAxisDate,
  gameIndexAtX,
  gameX,
  PAD,
  RANGE_BUTTON_LABEL,
  windowRows,
  windowSpanCaption,
  windowSpanSpoken,
  windowRunningNet,
  X_INSET_RIGHT,
  X_LABEL_W,
  xLabelIndices,
  Y_LABEL_W,
  yScale,
  yTicks,
} from '@/utils/netChart';
import { outcomeOf, PlayerGameRow } from '@/utils/tableStats';

const CHART_HEIGHT = 180;
const MUTED = Colors.dark.textMuted;

type Props = { rows: PlayerGameRow[]; width: number; now?: Date };

const outcomeColor = (net: number): string => {
  const o = outcomeOf(net);
  return o === 'up' ? Colors.dark.statUp : o === 'down' ? Colors.dark.statDown : Colors.dark.text;
};

/** Draggable net-over-time block: headline, readout, y axis + chart, x dates, range buttons. rows are oldest first. */
export default function PlayerNetChart({ rows, width, now }: Props) {
  const { formatAmount, formatAmountCompact } = useCurrency();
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

  // One coordinate system: the SVG is plotWidth wide, games lay out over innerWidth.
  const plotWidth = Math.max(width - Y_LABEL_W, 1);
  const innerWidth = Math.max(plotWidth - X_INSET_RIGHT, 1);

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

  const scale = yScale(points, CHART_HEIGHT, PAD);
  const ticks = yTicks(scale);
  const sameYear = axisSameYear(win);

  const total = points[n - 1];
  const a11y =
    n === 1
      ? `Net over time, 1 game, ${formatMonthYear(win[0].date)}, ${signed(total)}`
      : `Net over time, ${n} games, ${windowSpanSpoken(win)}, ending ${signed(total)}`;

  // The pin survives the switch when its game is in the new window; the effect above clears it otherwise.
  const changeRange = (r: ChartRange) => setRange(r);

  return (
    <View style={styles.block}>
      <View style={styles.headRow}>
        <Text style={[styles.headline, { color: outcomeColor(shown) }]}>{signed(shown)}</Text>
      </View>
      <View style={styles.readoutRow} testID="net-readout">
        {row ? (
          <>
            <Text style={styles.readoutFixed}>{`${formatShortDate(row.date)} · `}</Text>
            <Text style={styles.readoutName} numberOfLines={1}>
              {row.gameName}
            </Text>
            <Text style={styles.readoutAmount}>{signed(row.net)}</Text>
          </>
        ) : (
          <>
            <Text style={[styles.caption, { flex: 1 }]} numberOfLines={1}>{windowSpanCaption(win)}</Text>
            <Text style={styles.caption} numberOfLines={1}>{`${n} ${n === 1 ? 'game' : 'games'}`}</Text>
          </>
        )}
      </View>
      <View style={styles.chartRow}>
        <View style={{ width: Y_LABEL_W, height: CHART_HEIGHT, backgroundColor: 'transparent' }}>
          {ticks.map((t) => (
            <Text
              key={t}
              style={[styles.yLabel, { top: scale.yOf(t) - 6 }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
            >
              {formatAmountCompact(t)}
            </Text>
          ))}
        </View>
        <GestureDetector gesture={gesture}>
          <View
            style={{ width: plotWidth, height: CHART_HEIGHT, backgroundColor: 'transparent' }}
            accessible
            accessibilityLabel={a11y}
          >
            <NetOverTimeChart
              points={points}
              width={plotWidth}
              height={CHART_HEIGHT}
              selectedIndex={sel}
            />
          </View>
        </GestureDetector>
      </View>
      <View style={[styles.xRow, { marginLeft: Y_LABEL_W, width: plotWidth }]}>
        {xLabelIndices(n).map((i) => {
          const left = Math.min(
            Math.max(gameX(i, innerWidth, n) - X_LABEL_W / 2, 0),
            plotWidth - X_LABEL_W,
          );
          return (
            <Text key={i} style={[styles.xLabel, { left }]} numberOfLines={1}>
              {formatAxisDate(win[i].date, sameYear)}
            </Text>
          );
        })}
      </View>
      {rows.length > 1 && (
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

const styles = StyleSheet.create({
  block: { backgroundColor: 'transparent' },
  headRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, backgroundColor: 'transparent' },
  headline: { fontSize: 28, fontWeight: 'bold' },
  caption: { fontSize: 13, color: MUTED },
  // Always mounted at a fixed height so the plot never shifts when a game is selected.
  readoutRow: { flexDirection: 'row', alignItems: 'center', height: 18, marginTop: 2, backgroundColor: 'transparent' },
  readoutFixed: { fontSize: 13, color: 'rgba(255,255,255,0.8)', flexShrink: 0 },
  readoutAmount: { fontSize: 13, color: 'rgba(255,255,255,0.8)', flexShrink: 0, marginLeft: 8 },
  readoutName: { fontSize: 13, color: 'rgba(255,255,255,0.8)', flex: 1 },
  chartRow: { flexDirection: 'row', marginTop: 8, backgroundColor: 'transparent' },
  yLabel: {
    position: 'absolute',
    left: 0,
    width: Y_LABEL_W - 6,
    height: 12,
    lineHeight: 12,
    includeFontPadding: false,
    fontSize: 10,
    textAlign: 'right',
    color: MUTED,
  },
  xRow: { height: 16, marginTop: 4, backgroundColor: 'transparent' },
  xLabel: { position: 'absolute', top: 0, width: X_LABEL_W, fontSize: 10, textAlign: 'center', color: MUTED },
  rangeRow: { flexDirection: 'row', justifyContent: 'center', gap: 20, marginTop: 4, backgroundColor: 'transparent' },
  // Text-only buttons; min 44x44 keeps the tap target without a pill ("All" alone is ~20pt wide).
  rangeBtn: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  rangeBtnOff: { opacity: 0.35 },
  rangeText: { fontSize: 13, color: MUTED },
  rangeTextActive: { color: Colors.dark.purp, fontWeight: '600' },
});
