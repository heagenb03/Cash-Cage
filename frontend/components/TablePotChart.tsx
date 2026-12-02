import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Line, Rect } from 'react-native-svg';

import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { useCurrency } from '@/contexts/CurrencyContext';
import { formatShortDate } from '@/utils/formatUtils';
import {
  axisSameYear,
  CHART_RANGES,
  ChartRange,
  formatAxisDate,
  PAD,
  RANGE_BUTTON_LABEL,
  windowRows,
  windowSpanCaption,
  windowSpanSpoken,
  X_LABEL_W,
  xLabelIndices,
  Y_LABEL_W,
} from '@/utils/netChart';
import { PotRow } from '@/utils/tableStats';

const PLOT_HEIGHT = 170;
const MUTED = Colors.dark.textMuted;
const MIN_BAR = 1.5;
// About a 10-game bar, so one or two games draw normal bars instead of a ~235pt block.
const MAX_BAR = 28;
const Y_HEADROOM = 1.05;

type Props = { rows: PotRow[]; width: number; onViewGame: (gameId: string) => void; now?: Date };

/** Slot model: n equal slots across the padded plot. Not gameIndexAtX (that has the line chart's x=0 anchor). */
const barIndexAtX = (x: number, plotWidth: number, n: number): number => {
  const slot = plotWidth / n;
  return Math.min(Math.max(Math.floor((x - PAD) / slot), 0), n - 1);
};

/** Pot-per-game bar chart: headline, caption/readout, bars with an average line, range buttons. rows are oldest first. */
export default function TablePotChart({ rows, width, onViewGame, now }: Props) {
  const { formatAmount, formatAmountCompact } = useCurrency();
  const [range, setRange] = useState<ChartRange>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const panActiveRef = useRef(false);
  const nowRef = useRef<Date>(now ?? new Date());
  const clock = now ?? nowRef.current;

  // If the chosen range has no games (rows changed under it), show all games.
  const effectiveRange: ChartRange =
    range !== 'all' && windowRows(rows, range, clock).length === 0 ? 'all' : range;
  const win = useMemo(() => windowRows(rows, effectiveRange, clock), [rows, effectiveRange, clock]);
  const n = win.length;
  // e.x is relative to the plot view, which sits right of the y-label column.
  const plotViewWidth = Math.max(width - Y_LABEL_W, 1);
  const plotWidth = Math.max(width - Y_LABEL_W - PAD * 2, 1);

  // Selection is keyed on the game id, so a row leaving the window clears it by construction.
  const apply = useCallback((id: string | null) => {
    selectedRef.current = id;
    setSelectedId(id);
  }, []);

  // A selected game that left the window is cleared for real (state and ref), not just hidden,
  // so the next tap selects and the old id cannot reappear if its row returns.
  useEffect(() => {
    const id = selectedRef.current;
    if (id != null && !win.some((r) => r.gameId === id)) apply(null);
  }, [win, apply]);

  const gesture = useMemo(() => {
    const live = () => selectedRef.current != null && win.some((r) => r.gameId === selectedRef.current);
    const idAt = (x: number) => win[barIndexAtX(x, plotWidth, n)].gameId;
    const select = (x: number) => {
      if (n === 0) return;
      const id = idAt(x);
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
        apply(live() ? null : idAt(e.x));
      });
    return Gesture.Race(pan, tap);
  }, [win, n, plotWidth, apply]);

  if (rows.length === 0) return null;

  const selIndex = selectedId != null ? win.findIndex((r) => r.gameId === selectedId) : -1;
  const row = selIndex >= 0 ? win[selIndex] : null;
  const total = win.reduce((s, r) => s + r.pot, 0);
  const avg = total / n;
  const max = win.reduce((m, r) => Math.max(m, r.pot), 0);
  const yOf = (v: number): number => PLOT_HEIGHT - (max > 0 ? (v / (max * Y_HEADROOM)) * PLOT_HEIGHT : 0);
  const slot = plotWidth / n;
  const sameYear = axisSameYear(win);
  const barW = Math.min(Math.max(slot * 0.7, MIN_BAR), MAX_BAR);

  const span = windowSpanCaption(win);
  const gamesLabel = `${n} ${n === 1 ? 'game' : 'games'}`;
  const a11y = `${gamesLabel}, ${windowSpanSpoken(win)}, total ${formatAmount(total)}, average ${formatAmount(avg)}`;

  // VoiceOver speaks accessibilityValue after a step, not a changed label, so the text lives there.
  const plotValue = row
    ? `${formatShortDate(row.date)}, ${row.name}, pot ${formatAmount(row.pot)}, ${row.players} ${row.players === 1 ? 'player' : 'players'}, game ${selIndex + 1} of ${n}`
    : a11y;

  // Screen-reader stepping: idle increment starts at the oldest game, idle decrement at the newest.
  const onA11yAction = (e: { nativeEvent: { actionName: string } }) => {
    const name = e.nativeEvent.actionName;
    if (name === 'activate') {
      if (row) onViewGame(row.gameId);
      return;
    }
    if (n === 0 || (name !== 'increment' && name !== 'decrement')) return;
    const next =
      selIndex < 0
        ? name === 'increment'
          ? 0
          : n - 1
        : Math.min(Math.max(selIndex + (name === 'increment' ? 1 : -1), 0), n - 1);
    apply(win[next].gameId);
  };

  // The pin survives the switch when its game is in the new window; the effect above clears it otherwise.
  const changeRange = (r: ChartRange) => setRange(r);

  return (
    <View style={styles.block}>
      <View style={styles.headRow} testID="pot-head">
        <Text style={styles.headline}>{formatAmount(row ? row.pot : total)}</Text>
        <Text style={styles.suffix}>{row ? 'pot' : 'tracked'}</Text>
      </View>
      <View style={styles.captionRow} testID="pot-caption">
        {row ? (
          <>
            <Text style={styles.readoutFixed}>{`${formatShortDate(row.date)} · `}</Text>
            <Text style={styles.readoutName} numberOfLines={1}>
              {row.name}
            </Text>
            <Text style={styles.readoutFixed}>{` · ${row.players} ${row.players === 1 ? 'player' : 'players'}`}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View ${row.name}`}
              hitSlop={12}
              onPress={() => onViewGame(row.gameId)}
              style={styles.viewBtn}
            >
              <Text style={styles.viewText}>View game ›</Text>
            </Pressable>
          </>
        ) : (
          <Text style={styles.caption}>{`${gamesLabel} · ${span}`}</Text>
        )}
      </View>
      <View style={styles.chartRow}>
        <View testID="pot-y-col" style={styles.yCol}>
          {(max > 0 ? [max, 0] : [0]).map((t, i) => (
            <Text
              key={i}
              style={[styles.yLabel, { top: Math.min(Math.max(yOf(t) - 6, 0), PLOT_HEIGHT - 12) }]}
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
            testID="pot-plot"
            style={[styles.plot, { width: plotViewWidth }]}
            accessible
            accessibilityLabel="Pot per game"
            accessibilityValue={{ text: plotValue }}
            accessibilityHint={row ? 'Double-tap to view this game' : undefined}
            accessibilityRole="adjustable"
            accessibilityActions={
              row
                ? [{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]
                : [{ name: 'increment' }, { name: 'decrement' }]
            }
            onAccessibilityAction={onA11yAction}
          >
            <Svg width={plotViewWidth} height={PLOT_HEIGHT}>
              {win.map((r, i) => {
                const y = yOf(r.pot);
                return (
                  <Rect
                    key={r.gameId}
                    x={PAD + i * slot + (slot - barW) / 2}
                    y={y}
                    width={barW}
                    height={PLOT_HEIGHT - y}
                    rx={Math.min(2, barW / 2)}
                    fill={Colors.dark.purp}
                    opacity={selIndex < 0 ? 0.85 : i === selIndex ? 1 : 0.35}
                  />
                );
              })}
              {n > 1 && (
                <Line
                  x1={0}
                  y1={yOf(avg)}
                  x2={plotViewWidth}
                  y2={yOf(avg)}
                  stroke="rgba(255,255,255,0.5)"
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
              )}
            </Svg>
            {n > 1 && (
              <Text style={[styles.avgLabel, { top: Math.max(yOf(avg) - 14, 0) }]} numberOfLines={1}>
                {`avg ${formatAmountCompact(avg)}`}
              </Text>
            )}
          </View>
        </GestureDetector>
      </View>
      <View style={[styles.xRow, { marginLeft: Y_LABEL_W, width: plotViewWidth }]} testID="pot-x-row">
        {xLabelIndices(n).map((i) => {
          const left = Math.min(
            Math.max(PAD + i * slot + slot / 2 - X_LABEL_W / 2, 0),
            plotViewWidth - X_LABEL_W,
          );
          return (
            <Text key={i} style={[styles.xLabel, { left }]} numberOfLines={1}>
              {formatAxisDate(win[i].date, sameYear)}
            </Text>
          );
        })}
      </View>
      <View style={styles.rangeRow} testID="pot-range-row">
        {rows.length > 1 ? (
          CHART_RANGES.map((r) => {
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
          })
        ) : (
          // One game: no range to pick, but keep the row's height so the tiles below don't jump.
          <View
            style={[styles.rangeBtn, styles.rangeBtnBlank]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        )}
      </View>
    </View>
  );
}

/**
 * Holds the chart's space while the Account page loads, so the stat tiles below never jump when the chart
 * mounts. Built from the chart's own styles, so the two heights match by construction.
 */
export function TablePotChartPlaceholder({ width }: { width: number }) {
  return (
    <View style={styles.block} testID="pot-chart-placeholder" accessible accessibilityLabel="Loading pot chart">
      <View style={styles.headRow} testID="pot-head">
        <Text style={styles.headline}>—</Text>
        <Text style={styles.suffix}>tracked</Text>
      </View>
      <View style={styles.captionRow} testID="pot-caption" />
      <View style={styles.chartRow}>
        <View testID="pot-y-col" style={styles.yCol} />
        <View testID="pot-plot" style={[styles.plot, { width: Math.max(width - Y_LABEL_W, 1) }]} />
      </View>
      <View style={[styles.xRow, { marginLeft: Y_LABEL_W, width: Math.max(width - Y_LABEL_W, 1) }]} testID="pot-x-row" />
      <View style={styles.rangeRow} testID="pot-range-row">
        <View style={[styles.rangeBtn, styles.rangeBtnBlank]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { backgroundColor: 'transparent' },
  chartRow: { flexDirection: 'row', marginTop: 8, backgroundColor: 'transparent' },
  yCol: { width: Y_LABEL_W, height: PLOT_HEIGHT, backgroundColor: 'transparent' },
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
  plot: { height: PLOT_HEIGHT, backgroundColor: 'transparent' },
  headRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, backgroundColor: 'transparent' },
  headline: { fontSize: 28, fontWeight: 'bold', color: Colors.dark.textPrimary },
  suffix: { fontSize: 15, color: MUTED },
  caption: { fontSize: 13, color: MUTED },
  // Always mounted at a fixed height so the plot never shifts when a bar is selected.
  captionRow: { flexDirection: 'row', alignItems: 'center', height: 18, marginTop: 2, backgroundColor: 'transparent' },
  readoutFixed: { fontSize: 13, color: 'rgba(255,255,255,0.8)', flexShrink: 0 },
  readoutName: { fontSize: 13, color: 'rgba(255,255,255,0.8)', flexShrink: 1 },
  viewBtn: { marginLeft: 'auto', paddingLeft: 12, flexShrink: 0, backgroundColor: 'transparent' },
  viewText: { fontSize: 13, color: Colors.dark.purp, fontWeight: '600' },
  avgLabel: { position: 'absolute', right: 0, fontSize: 10, color: MUTED },
  rangeRow: { flexDirection: 'row', justifyContent: 'center', gap: 20, marginTop: 4, backgroundColor: 'transparent' },
  rangeBtn: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  rangeBtnOff: { opacity: 0.35 },
  rangeBtnBlank: { backgroundColor: 'transparent' },
  rangeText: { fontSize: 13, color: MUTED },
  rangeTextActive: { color: Colors.dark.purp, fontWeight: '600' },
});
