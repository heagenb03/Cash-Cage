import React, { useCallback, useMemo, useState } from 'react';
import {
  StyleSheet,
  ScrollView,
  Platform,
  Pressable,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { Text, View } from '@/components/Themed';
import HudSectionHeader from '@/components/HudSectionHeader';
import Button from '@/components/Button';
import PaywallModal from '@/components/PaywallModal';
import { useAuth } from '@/contexts/AuthContext';
import { formatStatNumber, formatMonthYear, netBalanceDisplay } from '@/utils/formatUtils';
import { useCurrency } from '@/contexts/CurrencyContext';
import { getTrialLabel } from '@/utils/trialUtils';
import { useGame } from '@/contexts/GameContext';
import { loadSavedPlayers, type SavedPlayer } from '@/services/savedPlayersService';
import { hostStats, skippedByCurrency, tableView } from '@/utils/tableStats';
import { SUPPORTED_CURRENCIES, type CurrencyCode } from '@/constants/Currencies';
import { createCurrencyFormatters } from '@/utils/currencyFormat';
import TableRecordsBoard from '@/components/TableRecordsBoard';
import TableLeaderboard from '@/components/TableLeaderboard';
import PlayerStatsSheet from '@/components/PlayerStatsSheet';
import { useSectionsCollapsed } from '@/hooks/useSectionsCollapsed';
import { LEADERBOARD_PREVIEW, summaryRecord } from '@/utils/accountSections';
import { RECORD_LABELS, formatRecordValue, recordValueColor } from '@/utils/recordFormat';
import { isStatLocked } from '@/utils/statGate';

const DASH = '—';
const GREEN = '#00D66F';
const RED = '#FF3B5C';

// ---------------------------------------------------------------------------
// Account Screen
// ---------------------------------------------------------------------------

export default function AccountScreen() {
  const router = useRouter();
  const { user, userDoc, isPro, isTrialing, trialDaysRemaining } = useAuth();
  const { formatAmount, formatAmountCompact, meta, currency, currencySettled } = useCurrency();
  const { games, loading: gamesLoading } = useGame();
  const uid = user?.uid;

  const [savedPlayers, setSavedPlayers] = useState<SavedPlayer[]>([]);
  const [savedLoaded, setSavedLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { collapsed, toggle } = useSectionsCollapsed(uid);
  // Not saved: every visit starts at the top LEADERBOARD_PREVIEW rows.
  const [showAllLeaderboard, setShowAllLeaderboard] = useState(false);

  // Reload the saved pool whenever the tab regains focus, so a delete made in
  // Settings is reflected. loadSavedPlayers returns the local list, then pulls
  // Firestore in the background (a fresh install has nothing local until then).
  // Loading ends on the LOCAL result; a rejection (offline, permission) is an
  // empty list, so it can never spin forever.
  useFocusEffect(
    useCallback(() => {
      setShowAllLeaderboard(false);
      if (!uid) return undefined;
      let cancelled = false;
      const controller = new AbortController();
      loadSavedPlayers(
        uid,
        (list) => {
          if (!cancelled) setSavedPlayers(list);
        },
        controller.signal,
      )
        .catch((): SavedPlayer[] => [])
        .then((list) => {
          if (cancelled) return;
          setSavedPlayers(list);
          setSavedLoaded(true);
        });
      return () => {
        cancelled = true;
        controller.abort();
      };
    }, [uid]),
  );

  // currencySettled, not currencyReady: on an offline new device the currency can
  // stay unresolved; the table then classifies with the default (display only).
  // collapsed != null: the stored collapsed state must load before the
  // sections render, or a collapsed section flashes open on mount.
  const ready = !gamesLoading && currencySettled && savedLoaded && collapsed != null;

  const host = useMemo(() => hostStats(games, currency), [games, currency]);
  const skipped = useMemo(() => skippedByCurrency(games, currency), [games, currency]);
  const view = useMemo(
    () => tableView(games, savedPlayers, currency),
    [games, savedPlayers, currency],
  );

  const [showPaywall, setShowPaywall] = useState(false);

  const isFree = !isPro && !isTrialing;

  const hostingSince = userDoc?.createdAt ? formatMonthYear(userDoc.createdAt, meta.locale) : DASH;

  // Totals tracked in other currencies go on a small second line, formatted in
  // their own currency.
  const otherTracked = Object.entries(host.trackedByCurrency)
    .filter(([code]) => code !== currency)
    .map(([code, total]) =>
      code in SUPPORTED_CURRENCIES
        ? createCurrencyFormatters(code as CurrencyCode).formatAmountCompact(total)
        : `${total} ${code}`,
    );
  const trackedSub = ready && otherTracked.length ? `+ ${otherTracked.join(' + ')}` : null;
  // Key presence, not truthiness: a real total of 0 still shows as 0.
  const hasAccountGames = currency in host.trackedByCurrency;

  const stats: { label: string; value: string; sub?: string | null }[] = [
    { label: 'GAMES', value: ready ? formatStatNumber(host.games) : DASH },
    {
      label: 'TRACKED',
      value: ready && hasAccountGames ? formatAmountCompact(host.trackedByCurrency[currency]) : DASH,
      sub: trackedSub,
    },
    { label: 'PLAYERS', value: ready ? formatStatNumber(host.players) : DASH },
    {
      label: 'BIGGEST POT',
      value: ready && host.biggestPot != null ? formatAmountCompact(host.biggestPot) : DASH,
    },
    {
      label: 'AVG POT',
      value: ready && host.avgPot != null ? formatAmountCompact(host.avgPot) : DASH,
    },
    { label: 'HOSTING SINCE', value: hostingSince },
  ];

  const skippedLines = Object.entries(skipped).map(
    ([code, n]) => `${n} ${n === 1 ? 'game' : 'games'} in ${code} not included`,
  );
  const recordSummary = summaryRecord(view.records, isPro);
  const leaderboardLocked = isStatLocked('leaderboard', isPro);
  const leader = view.leaderboard[0];
  const leaderboardRows =
    showAllLeaderboard ? view.leaderboard : view.leaderboard.slice(0, LEADERBOARD_PREVIEW);
  const hiddenLeaderboardRows = view.leaderboard.length > leaderboardRows.length;
  const recordsCollapsed = collapsed?.records ?? false;
  const leaderboardCollapsed = collapsed?.leaderboard ?? false;

  const selectedName = selectedId
    ? savedPlayers.find((p) => p.id === selectedId)?.name ?? ''
    : '';

  return (
    <View style={styles.container}>
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>

        {/* Header */}
        <HudSectionHeader
          label="Account"
          centered={true}
          showSettingsIcon={true}
          onSettingsPress={() => router.push('/(tabs)/(profile)/settings' as any)}
        />

        {/* Membership card — free */}
        {isFree && (
          <View style={styles.membershipCardUpgrade}>
            <View style={styles.membershipHeader}>
              <Ionicons name="star" size={20} color="#B072BB" style={styles.membershipIcon} />
              <Text style={styles.membershipTitle}>CASH CAGE PRO</Text>
            </View>
            <Text style={styles.membershipFeatures}>
              Unlimited history · 50 players per game · 200 saved
            </Text>
            <Button
              title="Upgrade Now"
              variant="primary"
              fullWidth={true}
              onPress={() => setShowPaywall(true)}
              accessibilityLabel="Upgrade to Cash Cage Pro"
              accessibilityHint="Opens the subscription paywall"
            />
          </View>
        )}

        {/* Membership card — active trial */}
        {isTrialing && (
          <View style={styles.membershipCardTrial}>
            <View style={styles.membershipHeader}>
              <Ionicons name="star" size={16} color="#B072BB" />
              <Text style={styles.membershipBadgeText}>PRO TRIAL</Text>
            </View>
            <Text style={styles.membershipCountdown}>{getTrialLabel(trialDaysRemaining)}</Text>
            <TouchableOpacity onPress={() => setShowPaywall(true)} activeOpacity={0.7}>
              <Text style={styles.membershipLink}>Upgrade to keep Pro</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Stats */}
        <HudSectionHeader label="Stats" />
        <View style={styles.statsGrid}>
          {stats.map((s) => (
            <View key={s.label} style={styles.statTile}>
              <Text
                style={styles.statLabel}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {s.label}
              </Text>
              <Text
                style={styles.statValue}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.6}
              >
                {s.value}
              </Text>
              {s.sub ? (
                <Text
                  style={styles.statSub}
                  numberOfLines={2}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                >
                  {s.sub}
                </Text>
              ) : null}
            </View>
          ))}
        </View>

        {!ready ? (
          <Text style={styles.tableNote}>Loading your table…</Text>
        ) : view.leaderboard.length === 0 ? (
          <Text style={styles.tableNote}>
            {!hasAccountGames && skippedLines.length > 0
              ? `No games in ${currency} yet.`
              : 'Save players when you add them to a game to start their records.'}
          </Text>
        ) : (
          <>
            <HudSectionHeader
              label="Table records"
              onAction={() => toggle('records')}
              actionIcon={recordsCollapsed ? 'chevron-down' : 'chevron-up'}
              accessibilityLabel={recordsCollapsed ? 'Expand table records' : 'Collapse table records'}
              accessibilityHint={recordsCollapsed ? 'Shows every table record' : 'Shows one record instead of all'}
            />
            {!recordsCollapsed ? (
              <TableRecordsBoard records={view.records} onPressPlayer={setSelectedId} />
            ) : recordSummary ? (
              <Pressable
                onPress={() => toggle('records')}
                accessibilityRole="button"
                accessibilityLabel={`Table records: ${RECORD_LABELS[recordSummary.record.id]} ${recordSummary.record.name} ${formatRecordValue(recordSummary.record, { formatAmount, formatAmountCompact })}. Expand.`}
                style={styles.summaryRow}
              >
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryLabel}>
                    {`${RECORD_LABELS[recordSummary.record.id]}${recordSummary.record.active ? ' 🔥' : ''}`}
                  </Text>
                  <Text style={styles.summaryMuted}>
                    {`${recordSummary.visibleCount} ${recordSummary.visibleCount === 1 ? 'record' : 'records'}`}
                  </Text>
                </View>
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryName} numberOfLines={1}>{recordSummary.record.name}</Text>
                  <Text
                    style={[
                      styles.summaryValue,
                      recordValueColor(recordSummary.record)
                        ? { color: recordValueColor(recordSummary.record) }
                        : null,
                    ]}
                  >
                    {formatRecordValue(recordSummary.record, { formatAmount, formatAmountCompact })}
                  </Text>
                </View>
              </Pressable>
            ) : null}
            <HudSectionHeader
              label="Leaderboard"
              onAction={() => toggle('leaderboard')}
              actionIcon={leaderboardCollapsed ? 'chevron-down' : 'chevron-up'}
              accessibilityLabel={leaderboardCollapsed ? 'Expand leaderboard' : 'Collapse leaderboard'}
              accessibilityHint={leaderboardCollapsed ? 'Shows the ranked players' : 'Shows only the leader'}
            />
            {!leaderboardCollapsed ? (
              <>
                <TableLeaderboard rows={leaderboardRows} onPressPlayer={setSelectedId} />
                {hiddenLeaderboardRows && !leaderboardLocked ? (
                  <Pressable
                    onPress={() => setShowAllLeaderboard(true)}
                    accessibilityRole="button"
                    accessibilityLabel={`Show all ${view.leaderboard.length}`}
                    style={styles.showAllRow}
                  >
                    <Text style={styles.showAllText}>{`Show all ${view.leaderboard.length}`}</Text>
                  </Pressable>
                ) : null}
              </>
            ) : leader && !leaderboardLocked ? (
              <Pressable
                onPress={() => toggle('leaderboard')}
                accessibilityRole="button"
                accessibilityLabel={`Leaderboard: ${leader.name} leads ${netBalanceDisplay(leader.net, formatAmountCompact)}. Expand.`}
                style={styles.summaryRow}
              >
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryName} numberOfLines={1}>{`${leader.name} leads`}</Text>
                  <Text
                    style={[
                      styles.summaryValue,
                      leader.net > 0 ? { color: GREEN } : leader.net < 0 ? { color: RED } : null,
                    ]}
                  >
                    {netBalanceDisplay(leader.net, formatAmountCompact)}
                  </Text>
                </View>
                <Text style={[styles.summaryMuted, styles.summaryCount]}>
                  {`${view.leaderboard.length} ${view.leaderboard.length === 1 ? 'player' : 'players'}`}
                </Text>
              </Pressable>
            ) : null}
          </>
        )}
        {ready &&
          skippedLines.map((line) => (
            <Text key={line} style={styles.tableNote}>{line}</Text>
          ))}

      </ScrollView>

      <PlayerStatsSheet
        visible={selectedId != null}
        onClose={() => setSelectedId(null)}
        name={selectedName}
        stats={selectedId ? view.statsById[selectedId] ?? null : null}
        isPro={isPro}
      />

      <PaywallModal
        visible={showPaywall}
        onClose={() => setShowPaywall(false)}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },

  // Membership cards (unified radius 12, #1A1A1A, purple border)
  membershipCardUpgrade: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.4)',
    marginBottom: 20,
  },
  membershipCardTrial: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.3)',
    alignItems: 'center',
    gap: 6,
    marginBottom: 20,
  },
  membershipHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    backgroundColor: 'transparent',
  },
  membershipIcon: {
    marginRight: 8,
  },
  membershipTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#B072BB',
    letterSpacing: 2,
    backgroundColor: 'transparent',
  },
  membershipBadgeText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#B072BB',
    letterSpacing: 2,
    backgroundColor: 'transparent',
  },
  membershipFeatures: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.5)',
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 18,
    backgroundColor: 'transparent',
  },
  membershipCountdown: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.6)',
    backgroundColor: 'transparent',
  },
  membershipLink: {
    fontSize: 12,
    color: '#B072BB',
    textDecorationLine: 'underline',
    backgroundColor: 'transparent',
  },

  // Stats grid (3 columns, 2 rows)
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  statTile: {
    width: '31.5%',
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    paddingVertical: 12,
    paddingHorizontal: 10,
    marginBottom: 12,
  },
  statLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: 'rgba(176,114,187,0.65)',
    letterSpacing: 1,
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  statSub: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 4,
    backgroundColor: 'transparent',
  },
  // Collapsed-section summary rows (same card look as TableRecordsBoard)
  summaryRow: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  summaryLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  summaryLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: 'rgba(176,114,187,0.65)',
    letterSpacing: 1.5,
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  summaryName: {
    fontSize: 16,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.92)',
    backgroundColor: 'transparent',
    flexShrink: 1,
  },
  summaryValue: {
    fontSize: 15,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.92)',
    backgroundColor: 'transparent',
    marginLeft: 12,
  },
  summaryMuted: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
    backgroundColor: 'transparent',
  },
  summaryCount: {
    marginTop: 4,
  },
  showAllRow: {
    alignItems: 'center',
    paddingVertical: 10,
    marginBottom: 12,
    backgroundColor: 'transparent',
  },
  showAllText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B072BB',
    backgroundColor: 'transparent',
  },
  tableNote: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.5)',
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 12,
    lineHeight: 18,
    backgroundColor: 'transparent',
  },
  statValue: {
    fontSize: 16,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.92)',
    backgroundColor: 'transparent',
    ...Platform.select({
      ios: { fontFamily: 'SpaceMono' },
      android: { fontFamily: 'SpaceMono' },
      default: { fontFamily: 'monospace' },
    }),
  },
});
