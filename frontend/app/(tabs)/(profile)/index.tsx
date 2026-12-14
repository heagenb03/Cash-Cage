import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, ScrollView, useWindowDimensions } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { useTrackScreen } from '@/hooks/useTrackScreen';
import { track } from '@/services/usageEvents';
import { Text, View } from '@/components/Themed';
import HudSectionHeader from '@/components/HudSectionHeader';
import UpgradeCard from '@/components/UpgradeCard';
import { StatTileGrid } from '@/components/StatTile';
import PaywallModal from '@/components/PaywallModal';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrency } from '@/contexts/CurrencyContext';
import { freeUpgradeCopy, trialUpgradeCopy } from '@/utils/upgradeCardCopy';
import { useGame } from '@/contexts/GameContext';
import { useNetwork } from '@/contexts/NetworkContext';
import { profileGamesReady } from '@/utils/profileReady';
import { loadSavedPlayers, type SavedPlayer } from '@/services/savedPlayersService';
import {
  countedGames,
  formatGamesPerMonth,
  hostStats,
  potRows,
  skippedByCurrency,
  sortLeaderboard,
  tableView,
  type LeaderboardSortKey,
} from '@/utils/tableStats';
import TableRecordsBoard from '@/components/TableRecordsBoard';
import TableLeaderboard from '@/components/TableLeaderboard';
import SortControl, { LEADERBOARD_SORT_OPTIONS } from '@/components/SortControl';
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
  showUpgradeCard,
  viewGameAction,
  visibleRecords,
  type SectionsExpanded,
} from '@/utils/accountSections';
import type { PaywallTrigger } from '@/utils/paywallTrigger';
import { visibleHistoryIds } from '@/utils/tierLimits';

const DASH = '—';

// ---------------------------------------------------------------------------
// Account Screen
// ---------------------------------------------------------------------------

// What the stats sheet hands off once it has closed: the link picker or the paywall.
type SheetHandoff =
  | { kind: 'link'; player: SavedPlayer }
  | { kind: 'paywall'; trigger: PaywallTrigger };

export default function AccountScreen() {
  const nav = useGuardedRouter();
  useTrackScreen('profile_viewed');
  // Every page fills the width on tablets too; only the sheets keep the 640pt card.
  const { width } = useWindowDimensions();
  const { user, isPro, isTrialing, trialDaysRemaining, tierKnown } = useAuth();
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
  const countedCount = useMemo(() => countedGames(games, currency).length, [games, currency]);
  const hasAccountGames = countedCount > 0;
  const upgradeCopy = useMemo(
    () => (isTrialing ? trialUpgradeCopy(trialDaysRemaining) : freeUpgradeCopy(ready ? countedCount : 0)),
    [isTrialing, trialDaysRemaining, countedCount, ready],
  );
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
  const [paywallTrigger, setPaywallTrigger] = useState<PaywallTrigger | undefined>(undefined);

  // Gate seam: the screen owns the rows, so a later gate can slice them here.
  const chartRows = useMemo(() => potRows(games, currency), [games, currency]);

  const handleViewGame = (gameId: string) => {
    const action = viewGameAction(isPro, tierKnown, visibleHistoryIds(games, isPro).has(gameId));
    if (action === 'none') return; // tier unknown: no paywall until it is known
    if (action === 'open') {
      nav.push({ pathname: '/played-game', params: { gameId } } as any);
      return;
    }
    setPaywallTrigger({ kind: 'history' });
    setShowPaywall(true);
  };

  const stats: { label: string; value: string }[] = [
    { label: 'AVG TABLE', value: ready && host.avgTable != null ? host.avgTable.toFixed(1) : DASH },
    {
      label: 'AVG BUY-IN',
      value: ready && host.avgBuyIn != null ? formatAmountCompact(host.avgBuyIn) : DASH,
    },
    {
      label: 'GAMES / MONTH',
      value: ready && host.gamesPerMonth != null ? formatGamesPerMonth(host.gamesPerMonth) : DASH,
    },
  ];

  const skippedLines = Object.entries(skipped).map(
    ([code, n]) => `${n} ${n === 1 ? 'game' : 'games'} in ${code} not included`,
  );
  // Fixed RECORD_ORDER preview; locked records are shown (as locked cards) and counted.
  const records = previewSlice(
    visibleRecords(view.records, isPro),
    expanded.records,
    RECORDS_PREVIEW,
  );
  const showSort = view.leaderboard.length >= 2;
  const board = previewSlice(
    sortedLeaderboard,
    expanded.leaderboard,
    LEADERBOARD_PREVIEW,
  );

  // Close the stats sheet first, then open the picker: two stacked Modals misbehave on iOS,
  // so there the picker waits for the sheet's onDismiss (see createPickerHandoff).
  const openPickerRef = useRef(openPicker);
  openPickerRef.current = openPicker;
  const handoffRef = useRef<ReturnType<typeof createPickerHandoff<SheetHandoff>> | null>(null);
  if (!handoffRef.current) {
    handoffRef.current = createPickerHandoff<SheetHandoff>(Platform.OS, (t) => {
      if (t.kind === 'link') {
        openPickerRef.current(t.player);
      } else {
        setPaywallTrigger(t.trigger);
        setShowPaywall(true);
      }
    });
  }
  // Opening the sheet for a player invalidates any hand-off still waiting on an earlier dismiss.
  const openStatsSheet = (id: string) => {
    handoffRef.current?.reset();
    setSelectedId(id);
  };
  const handleLinkPastGames = () => {
    const target = savedPlayers.find((p) => p.id === selectedId);
    if (!target) return;
    track('link_past_games_used');
    handoffRef.current?.request({ kind: 'link', player: target }, () => setSelectedId(null));
  };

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
          onSettingsPress={() => nav.push('/(tabs)/(profile)/settings' as any)}
        />

        {/* Upgrade card: free and trial */}
        {showUpgradeCard(isPro, isTrialing, tierKnown) && (
          <UpgradeCard
            copy={upgradeCopy}
            onPress={() => {
              setPaywallTrigger(undefined);
              setShowPaywall(true);
            }}
            style={{ marginBottom: 20 }}
          />
        )}

        {ready && chartRows.length > 0 ? (
          <View style={styles.chartWrap}>
            <TablePotChart rows={chartRows} width={width - 40} onViewGame={handleViewGame} />
          </View>
        ) : null}
        {/* Holds the chart's space while loading so the tiles below don't jump when it mounts. */}
        {!ready ? (
          <View style={styles.chartWrap}>
            <TablePotChartPlaceholder width={width - 40} />
          </View>
        ) : null}

        {/* Host tiles */}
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
            <TableRecordsBoard
              records={records.shown}
              onPressPlayer={openStatsSheet}
              onLockedPress={(trigger) => {
                if (!tierKnown) return; // tier unknown: a paid Pro may look locked for a moment
                track('locked_stat_tapped', { which: trigger.kind === 'stat' ? trigger.id : trigger.kind });
                setPaywallTrigger(trigger);
                setShowPaywall(true);
              }}
            />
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
                showSort
                  ? (space: number | null) => (
                      <SortControl
                        options={LEADERBOARD_SORT_OPTIONS}
                        accessibilityLabel="Sort leaderboard"
                        value={sortKey}
                        onChange={(key) => {
                          if (key !== sortKey) track('leaderboard_sorted', { sort: key });
                          setSortKey(key);
                        }}
                        space={space}
                      />
                    )
                  : undefined
              }
            />
            <TableLeaderboard rows={board.shown} onPressPlayer={openStatsSheet} sortKey={sortKey} />
            {board.hasMore ? (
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
        isTrialing={isTrialing}
        onLinkPastGames={handleLinkPastGames}
        onLockedPress={(trigger) => {
          if (!tierKnown) return; // tier unknown: no paywall until it is known
          track('locked_stat_tapped', { which: trigger.kind === 'stat' ? trigger.id : trigger.kind });
          handoffRef.current?.request({ kind: 'paywall', trigger }, () => setSelectedId(null));
        }}
        onDismiss={() => handoffRef.current?.onDismiss()}
      />
      {linkSheet}

      <PaywallModal
        visible={showPaywall}
        onClose={() => {
          setShowPaywall(false);
          setPaywallTrigger(undefined);
        }}
        trigger={paywallTrigger}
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
