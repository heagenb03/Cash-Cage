/**
 * The bundled sample game, read-only.
 *
 * Top level like /g/[shareId]: outside (tabs), so nothing supplies safe-area
 * padding and the insets are read here. Renders through the SAME SummaryView and
 * buildSummaryListData as a real summary, fed by the bundled night scaled to the
 * account currency. Settlement cards start expanded and Pay opens an explainer
 * card instead of a payment app (SummaryView's `onSamplePay`).
 *
 * Reached from Home (`from=home`, a first-time user), from a game (`from=game`, the
 * help link) or from the help screen (`from=help`), which decides what "Start your own
 * game" does. From help there is no Start button and no sampleOpenedAt marker.
 * Its "?" pushes the help screen, except from help, where help is already directly
 * underneath and the button goes back to it instead of stacking a second one.
 *
 * Untested by jest on purpose: SummaryView renders a FlatList, which never returns
 * under jest-expo/node. The logic lives in tested pure modules; the wiring is a
 * device-QA item.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, TouchableOpacity } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { isNavLocked } from '@/utils/navLock';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text, View } from '@/components/Themed';
import AppModal, { appModalStyles } from '@/components/AppModal';
import Button from '@/components/Button';
import ModalButton from '@/components/ModalButton';
import SummaryView from '@/components/summary/SummaryView';
import SummaryHudHeader from '@/components/summary/SummaryHudHeader';
import type { SampleSettlementPay } from '@/components/summary/SettlementCard';
import Colors from '@/constants/Colors';
import { getPaymentMethodMeta } from '@/constants/PaymentMethods';
import { SAMPLE_GAME_NAME, SAMPLE_PAYMENTS } from '@/constants/sampleGame';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useGame } from '@/contexts/GameContext';
import { useReduceMotion } from '@/hooks/useReduceMotion';
import { useTrackScreen } from '@/hooks/useTrackScreen';
import { track } from '@/services/usageEvents';
import { markSampleOpened } from '@/services/firebaseService';
import type { PaymentMethod, PreferredPayment } from '@/types/game';
import {
  marksSampleOpened,
  sampleHelpAction,
  sampleSource,
  showsStartButton,
} from '@/utils/sampleEntry';
import { shouldMarkSampleOpened } from '@/utils/sampleOpened';
import { scaledSample } from '@/utils/sampleGame';
import { groupSettlementsByRecipient } from '@/utils/settlementUtils';
import { buildSummaryListData } from '@/utils/summaryListData';

/** uids already stamped this session, so a remount or a doc refresh never writes twice. */
const markedThisSession = new Set<string>();

interface PayCard {
  recipient: string;
  amount: number;
  method: PaymentMethod;
}

export default function SampleGameScreen() {
  const params = useLocalSearchParams<{ from?: string }>();
  const nav = useGuardedRouter();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const { user, userDoc, userDocUid } = useAuth();
  const { currency, formatAmount, formatAmountCompact } = useCurrency();
  const { createGame } = useGame();
  useTrackScreen('sample_game_opened');

  const source = sampleSource(params.from);
  const showStart = showsStartButton(source);
  const uid = user?.uid ?? null;

  // Re-runs when the user doc arrives: on a cold start it is null at first mount.
  useEffect(() => {
    if (!marksSampleOpened(source)) return;
    if (!shouldMarkSampleOpened(uid, userDocUid, userDoc, markedThisSession)) return;
    markedThisSession.add(uid as string);
    markSampleOpened(uid as string);
  }, [source, uid, userDocUid, userDoc]);

  const { balances, settlements, totalPot } = useMemo(() => scaledSample(currency), [currency]);

  const listData = useMemo(
    () =>
      buildSummaryListData({
        grouped: groupSettlementsByRecipient(settlements),
        balances,
        isBanker: false,
      }),
    [settlements, balances],
  );

  const paymentByName = useMemo(
    () => new Map<string, PreferredPayment>(SAMPLE_PAYMENTS),
    [],
  );

  // The card's text comes from `payCard`, which is NOT cleared on close: RN Modal
  // keeps its children mounted while it slides out, and a nulled payload would
  // blank the text mid-animation. Only the visible flag flips.
  const [payCard, setPayCard] = useState<PayCard | null>(null);
  const [payVisible, setPayVisible] = useState(false);

  const handleSamplePay = useCallback<SampleSettlementPay>((recipient, amount, method) => {
    setPayCard({ recipient, amount, method });
    setPayVisible(true);
  }, []);

  const starting = useRef(false);
  const handleStart = useCallback(async () => {
    if (starting.current || isNavLocked()) return;
    starting.current = true;
    if (source !== 'home') {
      // Back to the game it was opened from; the guard stops a double tap popping two screens.
      if (!nav.back()) starting.current = false;
      return;
    }
    try {
      // Lock first so a tap during createGame cannot drop the navigation and orphan the game.
      // Pop the sample first so Home is the screen under the new game: back from
      // the game returns to Home, not to the sample.
      const ran = await nav.withNavLockAsync(async (r) => {
        await createGame('Untitled Game');
        track('game_created', { source: 'sample' });
        track('sample_game_started');
        r.back();
        r.push('/game/active' as any);
      });
      if (!ran) starting.current = false;
    } catch (error) {
      starting.current = false;
      Alert.alert('Error', 'Failed to create game');
      console.error('Error creating game:', error);
    }
  }, [source, nav, createGame]);

  const payLabel = payCard ? getPaymentMethodMeta(payCard.method).label : '';

  const listHeader = (
    <>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.gameTitle}>{SAMPLE_GAME_NAME}</Text>
          <View style={styles.tag}>
            <Text style={styles.tagText}>SAMPLE</Text>
          </View>
        </View>
        <Text style={styles.gameMeta}>
          {`${balances.length} players · ${settlements.length} payments settle the table`}
        </Text>
      </View>

      <View style={styles.heroPotSection}>
        <SummaryHudHeader label="TOTAL POT" />
        <View style={styles.heroPotDisplay}>
          <Text style={styles.heroPotAmount}>{formatAmount(totalPot)}</Text>
        </View>
      </View>

      <SummaryHudHeader label="SETTLEMENTS" />
      <Text style={styles.caption}>Pay opens Venmo, Cash App or PayPal with the amount filled in.</Text>
    </>
  );

  return (
    <View style={styles.container}>
      <View style={[styles.bar, { paddingTop: insets.top }]}>
        <View style={styles.barRow}>
          <View style={styles.wordmarkBlock}>
            <Text style={styles.wordmark}>CASH CAGE</Text>
            <View style={styles.rule} />
          </View>
          <TouchableOpacity
            onPress={() => nav.back()}
            style={[styles.iconButton, styles.iconLeft]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons name="arrow-back" size={26} color="#B072BB" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              if (sampleHelpAction(source) === 'back') nav.back();
              else nav.push('/how-it-works?from=sample' as any);
            }}
            style={[styles.iconButton, styles.iconRight]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Help"
          >
            <Ionicons name="help-circle-outline" size={24} color="#B072BB" />
          </TouchableOpacity>
        </View>
      </View>

      {/* With no actions block, inset the list frame so the last card clears the home indicator. */}
      <View
        style={[
          styles.content,
          !showStart && { paddingBottom: Math.max(insets.bottom, 20) },
        ]}
      >
        <SummaryView
          data={listData}
          formatAmount={formatAmount}
          formatAmountCompact={formatAmountCompact}
          paymentByName={paymentByName}
          reduceMotion={reduceMotion}
          onSamplePay={handleSamplePay}
          ListHeaderComponent={listHeader}
        />
      </View>

      {showStart && (
        <View style={[styles.actions, { paddingBottom: Math.max(insets.bottom, 20) }]}>
          <Button variant="primary" fullWidth title="Start your own game" onPress={handleStart} />
        </View>
      )}

      <AppModal
        visible={payVisible}
        onClose={() => setPayVisible(false)}
        contentStyle={appModalStyles.centeredContent}
      >
        <Ionicons name="paper-plane-outline" size={40} color="#B072BB" style={styles.payIcon} />
        <Text style={appModalStyles.title}>Pay in one tap</Text>
        <Text style={styles.payBody}>
          {payCard
            ? `In a real game, this opens ${payLabel} with ${formatAmount(payCard.amount)} to ${payCard.recipient} already filled in. This is a sample, so nothing opens.`
            : ''}
        </Text>
        <View style={styles.modalButtons}>
          <ModalButton variant="confirm" title="Got it" onPress={() => setPayVisible(false)} />
        </View>
      </AppModal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A0A' },
  bar: { backgroundColor: '#0A0A0A' },
  barRow: {
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  wordmarkBlock: { alignItems: 'center', backgroundColor: 'transparent' },
  // Same values as SharedGameChrome's wordmark and rule (kept in sync by hand).
  wordmark: {
    fontSize: 22,
    fontWeight: 'bold',
    letterSpacing: 3,
    color: Colors.dark.textPrimary,
  },
  rule: {
    marginTop: 4,
    width: 40,
    height: 2,
    borderRadius: 1,
    backgroundColor: '#B072BB',
    shadowColor: '#B072BB',
    shadowOffset: { width: 0, height: 0 },
    shadowRadius: 6,
    shadowOpacity: 0.7,
    elevation: 4,
  },
  iconButton: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    paddingHorizontal: 20,
    backgroundColor: 'transparent',
  },
  iconLeft: { left: 0 },
  iconRight: { right: 0 },
  content: { flex: 1, backgroundColor: 'transparent' },
  actions: {
    paddingHorizontal: 20,
    paddingTop: 20,
    backgroundColor: 'transparent',
  },
  header: { marginBottom: 32, backgroundColor: 'transparent' },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    backgroundColor: 'transparent',
  },
  gameTitle: { fontSize: 32, fontWeight: 'bold', color: '#B072BB', letterSpacing: 1 },
  tag: {
    borderWidth: 1,
    borderColor: '#B072BB',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: 'transparent',
  },
  tagText: { fontSize: 11, fontWeight: 'bold', color: '#B072BB', letterSpacing: 2 },
  gameMeta: { fontSize: 14, color: '#A0A0A0', marginTop: 4 },
  heroPotSection: { marginBottom: 32 },
  heroPotDisplay: { alignItems: 'center', backgroundColor: 'transparent' },
  heroPotAmount: { fontSize: 52, lineHeight: 56, fontWeight: 'bold', color: '#B072BB' },
  caption: {
    fontSize: 13,
    color: Colors.dark.textMuted,
    textAlign: 'center',
    marginBottom: 14,
  },
  payIcon: { marginBottom: 12 },
  payBody: {
    fontSize: 15,
    lineHeight: 22,
    color: Colors.dark.textSecondary,
    textAlign: 'center',
    marginBottom: 24,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
    backgroundColor: 'transparent',
  },
});
