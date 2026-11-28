import React, { useRef } from 'react';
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
import PlayerNetChart, { CARD_INSET } from '@/components/PlayerNetChart';
import Colors from '@/constants/Colors';
import { useCurrency } from '@/contexts/CurrencyContext';
import { isStatLocked, StatId } from '@/utils/statGate';
import { outcomeOf, PlayerGameRow, PlayerStats, Streak } from '@/utils/tableStats';
import { formatShortDate } from '@/utils/formatUtils';

const DASH = '—';
const MUTED = 'rgba(255,255,255,0.5)';
const EVEN = 'rgba(255,255,255,0.6)';
const H_PAD = 24;

interface PlayerStatsSheetProps {
  visible: boolean;
  onClose: () => void;
  name: string;
  stats: PlayerStats | null;
  isPro: boolean;
}

const formatDate = (d: Date): string => formatShortDate(d, DASH);

const formatStreak = (s: Streak | null): string =>
  s ? `${s.kind === 'up' ? 'W' : 'L'}${s.length}` : DASH;

/** Date span of a streak over the oldest-first rows; one date for a 1-game streak. */
const streakRange = (rows: PlayerGameRow[], s: Streak | null): string | undefined => {
  const end = s ? rows[s.endIndex] : undefined;
  const start = s ? rows[s.endIndex - s.length + 1] : undefined;
  if (!s || !end || !start) return undefined;
  const last = formatDate(end.date);
  if (s.length === 1) return last;
  return `${formatDate(start.date)} – ${last}`;
};

const gameContext = (r: PlayerGameRow | null): string | undefined =>
  r ? `${formatDate(r.date)} · ${r.gameName}` : undefined;

const outcomeColor = (net: number): string => {
  const o = outcomeOf(net);
  return o === 'up' ? Colors.dark.success : o === 'down' ? Colors.dark.danger : EVEN;
};

function SectionLabel({ label }: { label: string }) {
  return (
    <View style={styles.sectionLabelRow}>
      <View style={styles.sectionLine} />
      <Text style={styles.sectionLabel}>{label}</Text>
      <View style={styles.sectionLine} />
    </View>
  );
}

function Tile({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={styles.tile}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={[styles.tileValue, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

function LedgerRow({
  label,
  value,
  color,
  context,
}: {
  label: string;
  value: string;
  color?: string;
  context?: string;
}) {
  return (
    <View style={styles.ledgerRow}>
      <View style={styles.ledgerLeft}>
        <Text style={styles.ledgerLabel}>{label}</Text>
        {context ? (
          <Text style={styles.ledgerContext} numberOfLines={1}>
            {context}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.ledgerValue, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

export default function PlayerStatsSheet({
  visible,
  onClose,
  name: nameProp,
  stats: statsProp,
  isPro,
}: PlayerStatsSheetProps) {
  // The Modal keeps its children mounted while it slides out, but callers clear
  // name/stats the moment they close it. Remember what was shown while visible
  // and keep rendering that until the sheet is gone.
  const lastShown = useRef({ name: nameProp, stats: statsProp });
  if (visible) lastShown.current = { name: nameProp, stats: statsProp };
  const { name, stats } = visible ? { name: nameProp, stats: statsProp } : lastShown.current;
  const { formatAmount } = useCurrency();
  const { width } = useWindowDimensions();
  const show = (id: StatId) => !isStatLocked(id, isPro);

  const money = (n: number | null | undefined): string =>
    n == null ? DASH : formatAmount(n);
  const played = !!stats && stats.games > 0;
  const rowsNewestFirst = stats ? [...stats.rows].reverse() : [];
  const streak = stats?.currentStreak ?? null;
  const streakColor = streak
    ? streak.kind === 'up'
      ? Colors.dark.success
      : Colors.dark.danger
    : undefined;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.overlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityLabel="Close player stats"
          />
          <View style={styles.sheet}>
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
              <Text style={styles.name} numberOfLines={1}>
                {name}
              </Text>

              {!played || !stats ? (
                <Text style={styles.empty}>No completed games yet</Text>
              ) : (
                <>
                  {show('sheet.chart') && (
                    <PlayerNetChart rows={stats.rows} width={Math.max(0, width - H_PAD * 2 - CARD_INSET * 2)} />
                  )}

                  {show('sheet.summary') && (
                    <View style={styles.grid}>
                      <Tile label="GAMES" value={String(stats.games)} />
                      <Tile
                        label="WIN RATE"
                        value={stats.winRate != null ? `${Math.round(stats.winRate * 100)}%` : DASH}
                      />
                      <Tile label="STREAK" value={formatStreak(streak)} color={streakColor} />
                    </View>
                  )}

                  {show('sheet.averages') && (
                    <>
                      <SectionLabel label="Averages" />
                      <LedgerRow
                        label="Avg net"
                        value={money(stats.avgNet)}
                        color={stats.avgNet != null ? outcomeColor(stats.avgNet) : undefined}
                        context={
                          stats.avgNet != null
                            ? `across ${stats.games} ${stats.games === 1 ? 'game' : 'games'}`
                            : undefined
                        }
                      />
                      <LedgerRow
                        label="Avg buy-in"
                        value={money(stats.avgBuyIn)}
                        context={
                          stats.avgBuyIn != null
                            ? `${formatAmount(stats.rows.reduce((sum, r) => sum + r.buyIn, 0))} total`
                            : undefined
                        }
                      />
                      <LedgerRow
                        label="Biggest win"
                        value={money(stats.biggestWin?.net)}
                        color={stats.biggestWin ? Colors.dark.success : undefined}
                        context={gameContext(stats.biggestWin)}
                      />
                      <LedgerRow
                        label="Biggest loss"
                        value={money(stats.biggestLoss?.net)}
                        color={stats.biggestLoss ? Colors.dark.danger : undefined}
                        context={gameContext(stats.biggestLoss)}
                      />
                    </>
                  )}

                  {show('sheet.streaks') && (
                    <>
                      <SectionLabel label="Streaks" />
                      <LedgerRow
                        label="Longest win"
                        value={formatStreak(stats.longestWinStreak)}
                        color={stats.longestWinStreak ? Colors.dark.success : undefined}
                        context={streakRange(stats.rows, stats.longestWinStreak)}
                      />
                      <LedgerRow
                        label="Longest loss"
                        value={formatStreak(stats.longestLossStreak)}
                        color={stats.longestLossStreak ? Colors.dark.danger : undefined}
                        context={streakRange(stats.rows, stats.longestLossStreak)}
                      />
                    </>
                  )}

                  {show('sheet.history') && (
                    <>
                      <SectionLabel label="Game history" />
                      {rowsNewestFirst.map((r) => (
                        <View key={r.gameId} style={styles.historyRow}>
                          <View style={styles.historyLeft}>
                            <Text style={styles.historyName} numberOfLines={1}>
                              {r.gameName}
                            </Text>
                            <Text style={styles.historyDate}>{formatDate(r.date)}</Text>
                          </View>
                          <Text style={[styles.historyNet, { color: outcomeColor(r.net) }]}>
                            {formatAmount(r.net)}
                          </Text>
                        </View>
                      ))}
                    </>
                  )}

                  <Text style={styles.lastPlayed}>
                    {`Last played ${stats.lastPlayed ? formatDate(stats.lastPlayed) : DASH}`}
                  </Text>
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
    borderWidth: 1,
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
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 16,
    backgroundColor: 'transparent',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
    backgroundColor: 'transparent',
  },
  tile: {
    flexBasis: 0,
    flexGrow: 1,
    backgroundColor: '#1A1A1A',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  tileLabel: {
    fontSize: 9,
    letterSpacing: 1.5,
    color: 'rgba(176,114,187,0.65)',
    backgroundColor: 'transparent',
  },
  tileValue: {
    fontSize: 18,
    fontWeight: 'bold',
    color: 'rgba(255,255,255,0.92)',
    marginTop: 4,
    backgroundColor: 'transparent',
  },
  sectionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 24,
    marginBottom: 8,
    backgroundColor: 'transparent',
  },
  sectionLine: { flex: 1, height: 1, backgroundColor: 'rgba(176,114,187,0.2)' },
  sectionLabel: {
    fontSize: 12,
    letterSpacing: 2,
    color: '#B072BB',
    textTransform: 'uppercase',
    backgroundColor: 'transparent',
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#242424',
    backgroundColor: 'transparent',
  },
  ledgerLeft: { flex: 1, marginRight: 12, backgroundColor: 'transparent' },
  ledgerLabel: { fontSize: 14, color: MUTED, backgroundColor: 'transparent' },
  ledgerContext: { fontSize: 12, color: MUTED, marginTop: 2, backgroundColor: 'transparent' },
  ledgerValue: {
    fontSize: 14,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.92)',
    backgroundColor: 'transparent',
  },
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
  historyName: { fontSize: 14, color: 'rgba(255,255,255,0.92)', backgroundColor: 'transparent' },
  historyDate: { fontSize: 12, color: MUTED, marginTop: 2, backgroundColor: 'transparent' },
  historyNet: { fontSize: 14, fontWeight: '600', backgroundColor: 'transparent' },
  empty: { fontSize: 14, color: MUTED, paddingVertical: 8, backgroundColor: 'transparent' },
  lastPlayed: {
    fontSize: 12,
    color: MUTED,
    textAlign: 'center',
    marginTop: 24,
    backgroundColor: 'transparent',
  },
});
