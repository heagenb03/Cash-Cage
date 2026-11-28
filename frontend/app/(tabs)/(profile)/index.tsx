import React, { useCallback, useMemo, useState } from 'react';
import {
  StyleSheet,
  ScrollView,
  Platform,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { Text, View } from '@/components/Themed';
import HudSectionHeader from '@/components/HudSectionHeader';
import Button from '@/components/Button';
import PaywallModal from '@/components/PaywallModal';
import { useAuth } from '@/contexts/AuthContext';
import { formatStatNumber, formatMonthYear } from '@/utils/formatUtils';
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

const DASH = '—';

// ---------------------------------------------------------------------------
// Account Screen
// ---------------------------------------------------------------------------

export default function AccountScreen() {
  const router = useRouter();
  const { user, userDoc, isPro, isTrialing, trialDaysRemaining } = useAuth();
  const { formatAmountCompact, meta, currency, currencySettled } = useCurrency();
  const { games, loading: gamesLoading } = useGame();
  const uid = user?.uid;

  const [savedPlayers, setSavedPlayers] = useState<SavedPlayer[]>([]);
  const [savedLoaded, setSavedLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
    }, [uid]),
  );

  // currencySettled, not currencyReady: on an offline new device the currency can
  // stay unresolved; the table then classifies with the default (display only).
  const ready = !gamesLoading && currencySettled && savedLoaded;

  const host = useMemo(() => hostStats(games, currency), [games, currency]);
  const skipped = useMemo(() => skippedByCurrency(games, currency), [games, currency]);
  const view = useMemo(
    () => tableView(games, savedPlayers, currency),
    [games, savedPlayers, currency],
  );

  const [showPaywall, setShowPaywall] = useState(false);

  const displayName = userDoc?.displayName || user?.displayName || 'Anonymous';
  const email = userDoc?.email || user?.email || '';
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

        {/* Identity hero — text only, no avatar */}
        <View style={styles.hero}>
          <Text style={styles.heroName}>{displayName}</Text>
          {!!email && <Text style={styles.heroEmail}>{email}</Text>}
        </View>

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

        {/* Membership card — paid Pro */}
        {isPro && !isTrialing && (
          <View style={styles.membershipCardRow}>
            <Ionicons name="star" size={16} color="#B072BB" />
            <Text style={styles.membershipRowText}>
              Pro member{userDoc?.proSince ? ` since ${formatMonthYear(userDoc.proSince, meta.locale)}` : ''}
            </Text>
          </View>
        )}

        {/* Stats */}
        <HudSectionHeader label="Stats" centered={true} />
        <View style={styles.statsGrid}>
          {stats.map((s) => (
            <View key={s.label} style={styles.statTile}>
              <Text style={styles.statLabel}>{s.label}</Text>
              <Text style={styles.statValue} numberOfLines={1}>{s.value}</Text>
              {s.sub ? <Text style={styles.statSub} numberOfLines={1}>{s.sub}</Text> : null}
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
            <HudSectionHeader label="Table records" centered={true} />
            <TableRecordsBoard records={view.records} onPressPlayer={setSelectedId} />
            <HudSectionHeader label="Leaderboard" centered={true} />
            <TableLeaderboard rows={view.leaderboard} onPressPlayer={setSelectedId} />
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

  // Identity hero
  hero: {
    alignItems: 'center',
    paddingVertical: 20,
    marginBottom: 20,
    backgroundColor: 'transparent',
  },
  heroName: {
    fontSize: 22,
    fontWeight: '700',
    color: '#FFFFFF',
    backgroundColor: 'transparent',
  },
  heroEmail: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.45)',
    marginTop: 4,
    backgroundColor: 'transparent',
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
  membershipCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 14,
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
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
  membershipRowText: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.6)',
    backgroundColor: 'transparent',
  },

  // Stats grid (2 columns)
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  statTile: {
    width: '48%',
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    paddingVertical: 16,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  statLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: 'rgba(176,114,187,0.65)',
    letterSpacing: 1.5,
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  statSub: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 4,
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
    fontSize: 18,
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
