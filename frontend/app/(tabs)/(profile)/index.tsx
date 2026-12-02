import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, ScrollView, TouchableOpacity, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { Text, View } from '@/components/Themed';
import HudSectionHeader from '@/components/HudSectionHeader';
import Button from '@/components/Button';
import { StatTileGrid } from '@/components/StatTile';
import { CONTENT_MAX_WIDTH, contentWidth } from '@/constants/Layout';
import PaywallModal from '@/components/PaywallModal';
import { useAuth } from '@/contexts/AuthContext';
import { formatStatNumber, formatMonthYear } from '@/utils/formatUtils';
import { useCurrency } from '@/contexts/CurrencyContext';
import { getTrialLabel } from '@/utils/trialUtils';
import { useGame } from '@/contexts/GameContext';
import { useNetwork } from '@/contexts/NetworkContext';
import { profileGamesReady } from '@/utils/profileReady';
import { loadSavedPlayers, type SavedPlayer } from '@/services/savedPlayersService';
import {
  hostStats,
  potRows,
  skippedByCurrency,
  sortLeaderboard,
  tableView,
  type LeaderboardSortKey,
} from '@/utils/tableStats';
import { SUPPORTED_CURRENCIES, type CurrencyCode } from '@/constants/Currencies';
import { createCurrencyFormatters } from '@/utils/currencyFormat';
import TableRecordsBoard from '@/components/TableRecordsBoard';
import TableLeaderboard from '@/components/TableLeaderboard';
import LeaderboardSortControl from '@/components/LeaderboardSortControl';
import TablePotChart, { TablePotChartPlaceholder } from '@/components/TablePotChart';
import PlayerStatsSheet from '@/components/PlayerStatsSheet';
import { useLinkPastGames } from '@/hooks/useLinkPastGames';
import { createPickerHandoff } from '@/utils/linkPickerHandoff';
import ShowAllLink from '@/components/ShowAllLink';
import {
  LEADERBOARD_PREVIEW,
  RECORDS_PREVIEW,
  SECTIONS_PREVIEW,
  previewSlice,
  visibleRecords,
  type SectionsExpanded,
} from '@/utils/accountSections';
import { isStatLocked } from '@/utils/statGate';
import { FREE_HISTORY_LIMIT, visibleHistoryIds } from '@/utils/tierLimits';

const DASH = '—';

// ---------------------------------------------------------------------------
// Account Screen
// ---------------------------------------------------------------------------

export default function AccountScreen() {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const width = contentWidth(windowWidth);
  const wide = windowWidth > CONTENT_MAX_WIDTH;
  const { user, isPro, isTrialing, trialDaysRemaining, accountCreatedAt } = useAuth();
  const { formatAmount, formatAmountCompact, currency, currencySettled } = useCurrency();
  const { games, loading: gamesLoading, remoteSettled, loadedUid } = useGame();
  const { isOnline } = useNetwork();
  const uid = user?.uid;
  const { openPicker, sheet: linkSheet } = useLinkPastGames(uid ?? null);

  const [savedPlayers, setSavedPlayers] = useState<SavedPlayer[]>([]);
  const [savedLoaded, setSavedLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // "Show all" holds for the session only; every launch starts at the preview.
  const [expanded, setExpanded] = useState<SectionsExpanded>(SECTIONS_PREVIEW);
  // Leaderboard display order; session-only like "Show all", back to Net per account.
  const [sortKey, setSortKey] = useState<LeaderboardSortKey>('net');
  // Reset during render on an account change so account B never paints a frame
  // with account A's choice. Keyed on uid alone, never userDoc.
  const lastUidRef = useRef<string | undefined>(uid);
  // Which uid the page has already been ready for. A same-account reload (every
  // reconnect re-sync flips gamesLoading true) must not close the gate, or the chart
  // unmounts and loses its range and selection. Cleared on an account change.
  const readyUidRef = useRef<string | undefined>(undefined);
  const uidChanged = lastUidRef.current !== uid;
  if (uidChanged) {
    lastUidRef.current = uid;
    readyUidRef.current = undefined;
    setExpanded(SECTIONS_PREVIEW);
    setSortKey('net');
    // The saved pool belongs to the old account too; B's focus load refills it.
    setSavedLoaded(false);
    setSavedPlayers([]);
  }
  const toggle = useCallback(
    (section: keyof SectionsExpanded) => setExpanded((prev) => ({ ...prev, [section]: !prev[section] })),
    [],
  );

  // Reload the saved pool whenever the tab regains focus, so a delete made in
  // Settings is reflected. loadSavedPlayers returns the local list, then pulls
  // Firestore in the background (a fresh install has nothing local until then).
  // Loading ends on the LOCAL result; a rejection (offline, permission) is an
  // empty list, so it can never spin forever.
  useFocusEffect(
    useCallback(() => {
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
    }, [uid, isOnline]), // isOnline: re-pull when the connection returns while on the tab
  );

  // currencySettled, not currencyReady: on an offline new device the currency can
  // stay unresolved; the table then classifies with the default (display only).
  const readyNow =
    profileGamesReady(gamesLoading, games.length, remoteSettled, isOnline) &&
    currencySettled &&
    savedLoaded &&
    !uidChanged && // this pass still holds the old account's state; React re-renders it at once
    loadedUid === (uid ?? null); // games in context are this account's, not the previous one's
  if (readyNow && uid) readyUidRef.current = uid;
  const ready = readyNow || (uid !== undefined && readyUidRef.current === uid);

  const host = useMemo(() => hostStats(games, currency), [games, currency]);
  const skipped = useMemo(() => skippedByCurrency(games, currency), [games, currency]);
  const view = useMemo(
    () => tableView(games, savedPlayers, currency),
    [games, savedPlayers, currency],
  );
  const sortedLeaderboard = useMemo(
    () => sortLeaderboard(view.leaderboard, sortKey),
    [view.leaderboard, sortKey],
  );

  const [showPaywall, setShowPaywall] = useState(false);
  const [paywallMessage, setPaywallMessage] = useState<string | undefined>(undefined);

  // Gate seam: the screen owns the rows, so a later gate can slice them here.
  const chartRows = useMemo(() => potRows(games, currency), [games, currency]);

  const handleViewGame = (gameId: string) => {
    if (isPro || visibleHistoryIds(games, isPro).has(gameId)) {
      router.push({ pathname: '/played-game', params: { gameId } } as any);
      return;
    }
    setPaywallMessage(
      `Free accounts can open their ${FREE_HISTORY_LIMIT} most recent games. Upgrade to open every game.`,
    );
    setShowPaywall(true);
  };

  const isFree = !isPro && !isTrialing;

  const hostingSince = accountCreatedAt ? formatMonthYear(accountCreatedAt) : DASH;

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
  const leaderboardLocked = isStatLocked('leaderboard', isPro);
  // Fixed RECORD_ORDER preview; locked records are never shown or counted.
  const records = previewSlice(
    visibleRecords(view.records, isPro),
    expanded.records,
    RECORDS_PREVIEW,
  );
  const showSort = !leaderboardLocked && view.leaderboard.length >= 2;
  const board = previewSlice(
    sortedLeaderboard,
    expanded.leaderboard,
    LEADERBOARD_PREVIEW,
  );

  // Close the stats sheet first, then open the picker: two stacked Modals misbehave on iOS,
  // so there the picker waits for the sheet's onDismiss (see createPickerHandoff).
  const openPickerRef = useRef(openPicker);
  openPickerRef.current = openPicker;
  const handoffRef = useRef<ReturnType<typeof createPickerHandoff<SavedPlayer>> | null>(null);
  if (!handoffRef.current) {
    handoffRef.current = createPickerHandoff<SavedPlayer>(Platform.OS, (t) => openPickerRef.current(t));
  }
  // Opening the sheet for a player invalidates any hand-off still waiting on an earlier dismiss.
  const openStatsSheet = (id: string) => {
    handoffRef.current?.reset();
    setSelectedId(id);
  };
  const handleLinkPastGames = () => {
    const target = savedPlayers.find((p) => p.id === selectedId);
    if (!target) return;
    handoffRef.current?.request(target, () => setSelectedId(null));
  };

  const selectedName = selectedId
    ? savedPlayers.find((p) => p.id === selectedId)?.name ?? ''
    : '';

  return (
    <View style={styles.container}>
      <ScrollView style={styles.scrollView} contentContainerStyle={[styles.scrollContent, wide && { width, alignSelf: 'center' }]}>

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

        {ready && !isStatLocked('account.chart', isPro) && chartRows.length > 0 ? (
          <View style={styles.chartWrap}>
            <TablePotChart rows={chartRows} width={width - 40} onViewGame={handleViewGame} />
          </View>
        ) : null}
        {/* Holds the chart's space while loading so the tiles below don't jump when it mounts. */}
        {!ready && !isStatLocked('account.chart', isPro) ? (
          <View style={styles.chartWrap}>
            <TablePotChartPlaceholder width={width - 40} />
          </View>
        ) : null}

        {/* Stats */}
        <HudSectionHeader label="Stats" centered={true} />
        <View style={styles.tileGridWrap} testID="stat-tile-grid-wrap">
          <StatTileGrid
            width={width - 40}
            tiles={stats.map((s) => ({ ...s, key: s.label }))}
          />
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
            <HudSectionHeader label="Table records" centered={true} />
            <TableRecordsBoard records={records.shown} onPressPlayer={openStatsSheet} />
            {records.hasMore ? (
              <ShowAllLink
                expanded={expanded.records}
                total={records.total}
                noun="table records"
                onPress={() => toggle('records')}
              />
            ) : null}
            <HudSectionHeader
              label="Leaderboard"
              centered={true}
              right={
                showSort ? <LeaderboardSortControl value={sortKey} onChange={setSortKey} /> : undefined
              }
            />
            <TableLeaderboard rows={board.shown} onPressPlayer={openStatsSheet} sortKey={sortKey} />
            {board.hasMore && !leaderboardLocked ? (
              <ShowAllLink
                expanded={expanded.leaderboard}
                total={board.total}
                noun="leaderboard players"
                onPress={() => toggle('leaderboard')}
              />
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
        onLinkPastGames={handleLinkPastGames}
        onDismiss={() => handoffRef.current?.onDismiss()}
      />
      {linkSheet}

      <PaywallModal
        visible={showPaywall}
        onClose={() => {
          setShowPaywall(false);
          setPaywallMessage(undefined);
        }}
        triggerMessage={paywallMessage}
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

  chartWrap: { marginBottom: 20, backgroundColor: 'transparent' },
  tileGridWrap: { marginBottom: 12, backgroundColor: 'transparent' },
  tableNote: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.5)',
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 12,
    lineHeight: 18,
    backgroundColor: 'transparent',
  },
});
