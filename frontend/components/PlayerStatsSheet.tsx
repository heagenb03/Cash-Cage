import React, { useEffect, useRef } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Text, View } from '@/components/Themed';
import HudSectionHeader from '@/components/HudSectionHeader';
import LockedStatCard from '@/components/LockedStatCard';
import PlayerNetChart from '@/components/PlayerNetChart';
import ProTag from '@/components/ProTag';
import StatCard from '@/components/StatCard';
import { StatTileGrid } from '@/components/StatTile';
import { CONTENT_MAX_WIDTH, contentWidth } from '@/constants/Layout';
import Colors from '@/constants/Colors';
import { useCurrency } from '@/contexts/CurrencyContext';
import { track } from '@/services/usageEvents';
import { formatStreakLabel } from '@/utils/recordFormat';
import type { PaywallTrigger } from '@/utils/paywallTrigger';
import { statAccess, StatId } from '@/utils/statGate';
import { outcomeOf, PlayerGameRow, PlayerStats, round2, Streak } from '@/utils/tableStats';
import { shouldHideRepeatedDate } from '@/utils/gameName';
import {
  formatDayRange,
  formatShortDate,
  netBalanceDisplay,
} from '@/utils/formatUtils';

const DASH = '—';
const MUTED = Colors.dark.textMuted;
const EVEN = 'rgba(255,255,255,0.6)';
const H_PAD = 24;
const SHEET_BORDER = 1;

interface PlayerStatsSheetProps {
  visible: boolean;
  onClose: () => void;
  name: string;
  stats: PlayerStats | null;
  isPro: boolean;
  isTrialing: boolean;
  /** Called with the paywall message when a locked row, or the locked chart, is tapped. */
  onLockedPress?: (trigger: PaywallTrigger) => void;
  /** Opens the link-past-games picker for this player. The row shows only when passed. */
  onLinkPastGames?: () => void;
  /** Forwarded to the Modal; RN fires it on iOS only, once the slide-out has finished. */
  onDismiss?: () => void;
}

const formatDate = (d: Date): string => formatShortDate(d, DASH);

const formatStreak = (s: Streak | null): string =>
  s ? formatStreakLabel(s.kind === 'up' ? 'W' : 'L', s.length) : DASH;

/** Date span of a streak over the oldest-first rows; one date for a 1-game streak. */
const streakRange = (rows: PlayerGameRow[], s: Streak | null): string | undefined => {
  const end = s ? rows[s.endIndex] : undefined;
  const start = s ? rows[s.endIndex - s.length + 1] : undefined;
  if (!s || !end || !start) return undefined;
  return formatDayRange(start.date, end.date, DASH);
};

/** Net of the games inside a streak over the oldest-first rows; null when there is no streak. */
const streakNet = (rows: PlayerGameRow[], s: Streak | null): number | null => {
  if (!s) return null;
  const start = s.endIndex - s.length + 1;
  const run = rows.slice(start, s.endIndex + 1);
  if (start < 0 || run.length !== s.length) return null;
  return round2(run.reduce((sum, r) => sum + r.net, 0));
};

const outcomeColor = (net: number): string => {
  const o = outcomeOf(net);
  return o === 'up' ? Colors.dark.statUp : o === 'down' ? Colors.dark.statDown : EVEN;
};

const streakColor = (s: Streak | null): string | undefined =>
  s ? (s.kind === 'up' ? Colors.dark.statUp : Colors.dark.statDown) : undefined;

function Section({
  label,
  tagged,
  children,
}: {
  label: string;
  tagged?: boolean;
  children: React.ReactNode;
}) {
  return (
    <>
      <View style={styles.section}>
        <HudSectionHeader
          label={label}
          centered
          right={tagged ? <ProTag /> : undefined}
          labelAccessibilityLabel={tagged ? `${label}, Pro` : undefined}
        />
      </View>
      {children}
    </>
  );
}

export default function PlayerStatsSheet({
  visible,
  onClose,
  name: nameProp,
  stats: statsProp,
  isPro,
  isTrialing,
  onLockedPress,
  onLinkPastGames,
  onDismiss,
}: PlayerStatsSheetProps) {
  // The Modal keeps its children mounted while it slides out, but callers clear
  // name/stats the moment they close it. Remember what was shown while visible
  // and keep rendering that until the sheet is gone.
  const lastShown = useRef({ name: nameProp, stats: statsProp });
  if (visible) lastShown.current = { name: nameProp, stats: statsProp };
  const { name, stats } = visible ? { name: nameProp, stats: statsProp } : lastShown.current;
  const { formatAmount, formatAmountCompact } = useCurrency();
  const { width: windowWidth } = useWindowDimensions();
  const width = contentWidth(windowWidth);
  const wide = windowWidth > CONTENT_MAX_WIDTH;
  const access = (id: StatId) => statAccess(id, isPro, isTrialing);
  const lockedRow = (id: StatId, label: string, messageLabel: string = label) => (
    <LockedStatCard
      key={label}
      label={label}
      onPress={() => onLockedPress?.({ kind: 'stat', id, label: messageLabel })}
    />
  );

  const played = !!stats && stats.games > 0;

  // One event per opening, not per render. The chart event waits for an unlocked chart.
  const wasVisible = useRef(false);
  useEffect(() => {
    if (visible && !wasVisible.current) track('player_stats_opened');
    wasVisible.current = visible;
  }, [visible]);
  const chartUnlocked = visible && played && access('sheet.chart') !== 'locked';
  const chartTracked = useRef(false);
  useEffect(() => {
    if (!visible) {
      chartTracked.current = false;
      return;
    }
    if (chartUnlocked && !chartTracked.current) {
      chartTracked.current = true;
      track('player_net_chart_viewed');
    }
  }, [visible, chartUnlocked]);
  const rowsNewestFirst = stats ? [...stats.rows].reverse() : [];
  const streak = stats?.currentStreak ?? null;
  const hotStreak = stats?.longestWinStreak ?? null;
  const coldStreak = stats?.longestLossStreak ?? null;
  const streakTitle = (s: Streak | null): string | undefined => {
    const net = streakNet(stats?.rows ?? [], s);
    return net == null ? undefined : `${netBalanceDisplay(net, formatAmount)} over the run`;
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose} onDismiss={onDismiss}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.overlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityLabel="Close player stats"
          />
          <View style={[styles.sheet, wide && { width, alignSelf: 'center' }]}>
            <View style={styles.sheetAccent} />
            <TouchableOpacity
              style={styles.closeButton}
              onPress={onClose}
              accessibilityLabel="Close player stats"
            >
              <Ionicons name="close" size={22} color={MUTED} />
            </TouchableOpacity>

            <ScrollView
              style={{ flexShrink: 1 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.content}
            >
              {/* With games, the name heads the chart block in the net's row (1A, 2026-12-06). */}
              {!played || !stats ? (
                <>
                  <View style={styles.header}>
                    <Text style={styles.name} numberOfLines={1}>
                      {name}
                    </Text>
                  </View>
                  <Text style={styles.empty}>No completed games yet</Text>
                </>
              ) : (
                <>
                  <PlayerNetChart
                    title={name}
                    rows={stats.rows}
                    width={Math.max(0, width - H_PAD * 2 - SHEET_BORDER * 2)}
                    access={access('sheet.chart')}
                    onLockedPress={() => onLockedPress?.({ kind: 'stat', id: 'sheet.chart', label: 'NET OVER TIME' })}
                  />

                  {/* sheet.summary is free by design, so the tiles always render. */}
                  <View style={styles.tiles}>
                    <StatTileGrid
                      width={width - H_PAD * 2 - SHEET_BORDER * 2}
                      tiles={[
                        {
                          key: 'win',
                          label: 'WIN RATE',
                          value:
                            stats.winRate != null ? `${Math.round(stats.winRate * 100)}%` : DASH,
                        },
                        {
                          key: 'streak',
                          label: 'STREAK',
                          value: formatStreak(streak),
                          valueColor: streakColor(streak),
                        },
                        {
                          key: 'avg',
                          label: 'AVG NIGHT',
                          value:
                            stats.avgNet != null
                              ? netBalanceDisplay(stats.avgNet, formatAmountCompact)
                              : DASH,
                          valueColor:
                            stats.avgNet != null ? outcomeColor(stats.avgNet) : undefined,
                        },
                      ]}
                    />
                  </View>

                  <Section label="Nights" tagged={access('sheet.averages') === 'tagged'}>
                    {access('sheet.averages') === 'locked' ? (
                      <>
                        {lockedRow('sheet.averages', 'BIGGEST NIGHT')}
                        {lockedRow('sheet.averages', 'WORST NIGHT')}
                        {lockedRow('sheet.averages', 'AVG BUY-IN')}
                      </>
                    ) : (
                      <>
                      {stats.biggestWin ? (
                        <StatCard
                          label="BIGGEST NIGHT"
                          value={netBalanceDisplay(stats.biggestWin.net, formatAmount)}
                          valueColor={Colors.dark.statUp}
                          title={stats.biggestWin.gameName}
                          detail={
                            shouldHideRepeatedDate(stats.biggestWin.gameName, stats.biggestWin.date)
                              ? undefined
                              : formatDate(stats.biggestWin.date)
                          }
                        />
                      ) : (
                        <StatCard label="BIGGEST NIGHT" value={DASH} />
                      )}
                      {stats.biggestLoss ? (
                        <StatCard
                          label="WORST NIGHT"
                          value={netBalanceDisplay(stats.biggestLoss.net, formatAmount)}
                          valueColor={Colors.dark.statDown}
                          title={stats.biggestLoss.gameName}
                          detail={
                            shouldHideRepeatedDate(stats.biggestLoss.gameName, stats.biggestLoss.date)
                              ? undefined
                              : formatDate(stats.biggestLoss.date)
                          }
                        />
                      ) : (
                        <StatCard label="WORST NIGHT" value={DASH} />
                      )}
                      {stats.avgBuyIn != null ? (
                        <StatCard
                          label="AVG BUY-IN"
                          value={formatAmount(stats.avgBuyIn)}
                          title={`Over ${stats.games} ${stats.games === 1 ? 'game' : 'games'}`}
                          detail={`${formatAmount(
                            stats.rows.reduce((sum, r) => sum + r.buyIn, 0),
                          )} total`}
                        />
                      ) : (
                        <StatCard label="AVG BUY-IN" value={DASH} />
                      )}
                      </>
                    )}
                  </Section>

                  <Section label="Streaks" tagged={access('sheet.streaks') === 'tagged'}>
                    {access('sheet.streaks') === 'locked' ? (
                      <>
                        {lockedRow('sheet.streaks', 'HOT STREAK')}
                        {lockedRow('sheet.streaks', 'COLD STREAK')}
                      </>
                    ) : (
                      <>
                      <StatCard
                        label="HOT STREAK"
                        value={formatStreak(hotStreak)}
                        valueColor={hotStreak ? Colors.dark.statUp : undefined}
                        title={streakTitle(hotStreak)}
                        detail={streakRange(stats.rows, hotStreak)}
                      />
                      <StatCard
                        label="COLD STREAK"
                        value={formatStreak(coldStreak)}
                        valueColor={coldStreak ? Colors.dark.statDown : undefined}
                        title={streakTitle(coldStreak)}
                        detail={streakRange(stats.rows, coldStreak)}
                      />
                      </>
                    )}
                  </Section>

                  <Section label="Game history" tagged={access('sheet.history') === 'tagged'}>
                    {access('sheet.history') === 'locked' ? (
                      lockedRow(
                        'sheet.history',
                        `${stats.rows.length} ${stats.rows.length === 1 ? 'GAME' : 'GAMES'}`,
                        'GAME HISTORY',
                      )
                    ) : (
                      rowsNewestFirst.map((r) => (
                        <View key={r.gameId} style={styles.historyRow}>
                          <View style={styles.historyLeft}>
                            <Text style={styles.historyName} numberOfLines={1}>
                              {r.gameName}
                            </Text>
                            {/* A date-named game already shows its date; the same rule as Biggest night. */}
                            {!shouldHideRepeatedDate(r.gameName, r.date) && (
                              <Text style={styles.historyDate}>{formatDate(r.date)}</Text>
                            )}
                          </View>
                          <Text style={[styles.historyNet, { color: outcomeColor(r.net) }]}>
                            {netBalanceDisplay(r.net, formatAmount)}
                          </Text>
                        </View>
                      ))
                    )}
                  </Section>

                  {onLinkPastGames && (
                    <TouchableOpacity
                      onPress={onLinkPastGames}
                      style={styles.linkRow}
                      accessibilityRole="button"
                      accessibilityLabel="Link past games"
                    >
                      <Text style={styles.linkText}>Link past games</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#0A0A0A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: SHEET_BORDER,
    borderColor: '#242424',
    overflow: 'hidden',
    paddingBottom: 40,
    maxHeight: '90%',
  },
  sheetAccent: { height: 1, backgroundColor: 'rgba(176,114,187,0.15)' },
  closeButton: { alignSelf: 'flex-end', padding: 16, paddingBottom: 4 },
  content: { paddingHorizontal: H_PAD, paddingBottom: 8 },
  name: {
    fontSize: 22,
    fontWeight: 'bold',
    color: Colors.dark.textPrimary,
    marginBottom: 2,
    backgroundColor: 'transparent',
  },
  header: {
    paddingBottom: 12,
    marginBottom: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(176,114,187,0.35)',
    backgroundColor: 'transparent',
  },
  tiles: { marginTop: 16, backgroundColor: 'transparent' },
  section: { marginTop: 24, backgroundColor: 'transparent' },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#242424',
    backgroundColor: 'transparent',
  },
  historyLeft: { flex: 1, marginRight: 12, backgroundColor: 'transparent' },
  historyName: { fontSize: 14, color: Colors.dark.textPrimary, backgroundColor: 'transparent' },
  historyDate: { fontSize: 12, color: MUTED, marginTop: 2, backgroundColor: 'transparent' },
  historyNet: { fontFamily: 'SpaceMono', fontSize: 14, backgroundColor: 'transparent' },
  linkRow: { alignSelf: 'center', marginTop: 24, paddingVertical: 8, paddingHorizontal: 12 },
  linkText: { fontSize: 14, color: 'rgba(176,114,187,0.9)', backgroundColor: 'transparent' },
  empty: { fontSize: 14, color: MUTED, paddingVertical: 8, backgroundColor: 'transparent' },
});
