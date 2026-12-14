import { StyleSheet, FlatList, Alert, ListRenderItemInfo, TouchableOpacity } from 'react-native';
import { Text, View } from '@/components/Themed';
import { useGame } from '@/contexts/GameContext';
import { useIsFocused } from 'expo-router';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { Ionicons } from '@expo/vector-icons';
import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import GameCard from '@/components/GameCard';
import Button from '@/components/Button';
import ModalButton from '@/components/ModalButton';
import PaywallModal from '@/components/PaywallModal';
import type { PaywallTrigger } from '@/utils/paywallTrigger';
import AppModal, { appModalStyles } from '@/components/AppModal';
import { useAuth } from '@/contexts/AuthContext';
import { track } from '@/services/usageEvents';
import { Game } from '@/types/game';
import { useReduceMotion } from '@/hooks/useReduceMotion';
import { groupGamesByMonth } from '@/utils/historyGrouping';
import { completedNewestFirst, splitCompletedHistory } from '@/utils/tierLimits';
import HistoryMonthHeader from '@/components/HistoryMonthHeader';
import Colors from '@/constants/Colors';
import UpgradeCard from '@/components/UpgradeCard';
import { hiddenGamesCopy, trialUpgradeCopy } from '@/utils/upgradeCardCopy';
import { useFirstGamePending } from '@/hooks/useFirstGamePending';
import { useReviewOnOpen } from '@/hooks/useReviewOnOpen';
import { useReminderAsk } from '@/hooks/useReminderAsk';
import { useLaunchActive } from '@/services/launchStage';
import ReminderAskSheet from '@/components/ReminderAskSheet';
import { idsStillLeftover, leftoverLabel, oldLeftoverGames } from '@/utils/leftoverGames';
import { dismissLeftover, isLeftoverDismissed } from '@/services/leftoverDismissal';

function HudSectionHeader({ label }: { label: string }) {
  return (
    <View style={styles.hudHeader}>
      <View style={styles.hudLine} />
      <Text style={styles.hudLabel}>{label}</Text>
      <View style={styles.hudLine} />
    </View>
  );
}

function EmptyState({ label, onSamplePress }: { label: string; onSamplePress?: () => void }) {
  return (
    <View style={styles.emptyState}>
      {onSamplePress ? (
        <TouchableOpacity
          style={styles.samplePill}
          onPress={onSamplePress}
          accessibilityRole="button"
          accessibilityLabel="See a sample game"
          activeOpacity={0.7}
        >
          <Ionicons name="play-outline" size={16} color={Colors.dark.tint} />
          <Text style={styles.samplePillText}>See a sample game</Text>
        </TouchableOpacity>
      ) : (
        <View style={styles.emptyIconRing}>
          <Ionicons name={label === 'Active' ? 'play-circle-outline' : 'checkmark-circle-outline'} size={28} color="rgba(176,114,187,0.35)" />
        </View>
      )}
      <Text style={styles.emptyStateText}>No {label.toLowerCase()} games</Text>
    </View>
  );
}

const MAX_ANIMATED_CARDS = 5;

type ListItem =
  | { type: 'header'; label: string; key: string }
  | { type: 'monthHeader'; label: string; key: string }
  | { type: 'empty'; label: string; key: string }
  | { type: 'leftover'; count: number; key: string }
  | { type: 'game'; game: Game; isCompleted: boolean; entryIndex: number; key: string }
  | { type: 'upgrade'; hiddenCount: number; key: string };

export default function HomeScreen() {
  const { games, loading, setActiveGame, deleteGame, createGame } = useGame();
  const { isPro, isTrialing, trialDaysRemaining, user, accountCreatedAt } = useAuth();
  const nav = useGuardedRouter();
  const firstGamePending = useFirstGamePending();
  const focused = useIsFocused();
  // The launch overlay covers Home; iOS Modals would show above it, so the launch-time
  // popups treat Home as unfocused until it ends (false -> true is a focus gain, not a blur).
  const launchActive = useLaunchActive();
  const ask = useReminderAsk({
    uid: user?.uid ?? null,
    focused: focused && !launchActive,
    games,
    gamesLoaded: !loading,
  });
  useReviewOnOpen({
    focused: focused && !launchActive,
    games,
    accountCreatedAt,
    gamesLoaded: !loading,
    blocked: ask.blocking,
    consumeOpen: ask.tookOpen,
  });

  const [gameToDelete, setGameToDelete] = useState<{ id: string; name: string } | null>(null);
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const reduceMotionEnabled = useReduceMotion();
  const [showPaywall, setShowPaywall] = useState(false);
  const [paywallTrigger, setPaywallTrigger] = useState<PaywallTrigger | undefined>(undefined);
  const [trialBannerDismissed, setTrialBannerDismissed] = useState(false);

  // Leftover-games line. null = dismissal not read yet for this uid, so the line stays hidden
  // (a dismissed user never sees it flash on a cold start). Reset during render on uid change.
  const uid = user?.uid ?? null;
  const [leftoverUid, setLeftoverUid] = useState(uid);
  const [leftoverDismissed, setLeftoverDismissed] = useState<boolean | null>(null);
  if (leftoverUid !== uid) {
    setLeftoverUid(uid);
    setLeftoverDismissed(null);
  }
  // The list is captured when the modal opens and kept while it slides out, so names never blank.
  const [leftoverModal, setLeftoverModal] = useState<{ visible: boolean; games: { id: string; name: string }[] }>({
    visible: false,
    games: [],
  });

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    isLeftoverDismissed(uid).then((dismissed) => {
      if (!cancelled) setLeftoverDismissed(dismissed);
    });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const showTrialBanner = isTrialing && trialDaysRemaining <= 2 && !trialBannerDismissed;

  const listData = useMemo<ListItem[]>(() => {
    const byCreatedDesc = (a: Game, b: Game) => b.createdAt.getTime() - a.createdAt.getTime();

    const activeGames = games.filter(g => g.status === 'active').sort(byCreatedDesc);
    const completedGames = completedNewestFirst(games);
    const { visible: visibleCompleted, hiddenCount } = splitCompletedHistory(completedGames, isPro);

    const items: ListItem[] = [];
    let entryIndex = 0;
    const leftoverCount =
      firstGamePending && leftoverDismissed === false ? oldLeftoverGames(games, new Date()).length : 0;

    // Active section
    items.push({ type: 'header', label: 'Active', key: 'header-active' });
    if (leftoverCount > 0) {
      items.push({ type: 'leftover', count: leftoverCount, key: 'leftover' });
    }
    if (activeGames.length === 0) {
      items.push({ type: 'empty', label: 'Active', key: 'empty-active' });
    } else {
      activeGames.forEach((game) => {
        items.push({ type: 'game', game, isCompleted: false, entryIndex: entryIndex++, key: game.id });
      });
    }

    // History section — grouped by month of game.date, newest first
    items.push({ type: 'header', label: 'History', key: 'header-history' });
    if (visibleCompleted.length === 0) {
      items.push({ type: 'empty', label: 'History', key: 'empty-history' });
    } else {
      const groups = groupGamesByMonth(visibleCompleted, new Date());
      groups.forEach((group) => {
        items.push({ type: 'monthHeader', label: group.label, key: group.key });
        group.games.forEach((game) => {
          items.push({ type: 'game', game, isCompleted: true, entryIndex: entryIndex++, key: game.id });
        });
      });
    }

    if (hiddenCount > 0) {
      items.push({ type: 'upgrade', hiddenCount, key: 'upgrade-cta' });
    }

    return items;
  }, [games, isPro, firstGamePending, leftoverDismissed]);

  const handleGamePress = useSingleFlight(async (gameId: string, isCompleted: boolean) => {
    await setActiveGame(gameId);
    if (isCompleted) {
      nav.push('/game/summary' as any);
    } else {
      nav.push('/game/active' as any);
    }
  }, { navigates: true });

  const confirmDeleteGame = useCallback((game: { id: string; name: string }) => {
    setGameToDelete(game);
    setShowDeleteConfirmation(true);
  }, []);

  const handleDeleteGame = useCallback(async () => {
    if (!gameToDelete) return;

    try {
      await deleteGame(gameToDelete.id);
      setShowDeleteConfirmation(false);
      setGameToDelete(null);
    } catch (error) {
      Alert.alert('Error', 'Failed to delete game. Please try again.');
      console.error('Error deleting game:', error);
    }
  }, [gameToDelete, deleteGame]);
  const handleDeleteGameOnce = useSingleFlight(handleDeleteGame);

  const handleCreateNewGame = useSingleFlight(async () => {
    try {
      // Lock first: a tap during createGame would otherwise drop the push and orphan the game.
      await nav.withNavLockAsync(async (router) => {
        await createGame('Untitled Game');
        track('game_created', { source: 'home' });
        router.push('/game/active' as any);
      });
    } catch (error) {
      Alert.alert('Error', 'Failed to create game');
      console.error('Error creating game:', error);
    }
  }, { navigates: true });

  const openLeftoverConfirm = useCallback(() => {
    setLeftoverModal({
      visible: true,
      games: oldLeftoverGames(games, new Date()).map((g) => ({ id: g.id, name: g.name })),
    });
  }, [games]);

  const closeLeftoverConfirm = useCallback(() => {
    setLeftoverModal((m) => ({ ...m, visible: false }));
  }, []);

  const clearingLeftover = useRef(false);
  const handleClearLeftover = useCallback(async () => {
    if (clearingLeftover.current) return;
    clearingLeftover.current = true;
    try {
      // The captured list is for display only. Re-check against live games so a game that gained
      // a cash-out (or closed the first-game gate) while the modal was open is never deleted.
      const ids = firstGamePending
        ? idsStillLeftover(leftoverModal.games.map((g) => g.id), games, new Date())
        : [];
      for (const id of ids) {
        await deleteGame(id);
      }
      closeLeftoverConfirm();
    } catch (error) {
      Alert.alert('Error', 'Failed to delete games. Please try again.');
      console.error('Error deleting leftover games:', error);
    } finally {
      clearingLeftover.current = false;
    }
  }, [leftoverModal.games, games, firstGamePending, deleteGame, closeLeftoverConfirm]);

  const handleDismissLeftover = useCallback(() => {
    setLeftoverDismissed(true);
    if (uid) void dismissLeftover(uid);
  }, [uid]);

  const openSample = useCallback(() => {
    nav.push('/sample-game?from=home' as any);
  }, [nav]);

  const renderItem = useCallback(({ item }: ListRenderItemInfo<ListItem>) => {
    switch (item.type) {
      case 'header':
        return <HudSectionHeader label={item.label} />;
      case 'monthHeader':
        return <HistoryMonthHeader label={item.label} />;
      case 'empty':
        return (
          <EmptyState
            label={item.label}
            onSamplePress={item.label === 'Active' && firstGamePending ? openSample : undefined}
          />
        );
      case 'leftover':
        return (
          <View style={styles.leftoverRow}>
            <Text style={styles.leftoverText}>From trying it out?</Text>
            <TouchableOpacity
              onPress={openLeftoverConfirm}
              accessibilityRole="button"
              accessibilityLabel={leftoverLabel(item.count)}
              hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
            >
              <Text style={styles.leftoverLink}>{leftoverLabel(item.count)}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.leftoverClose}
              onPress={handleDismissLeftover}
              accessibilityRole="button"
              accessibilityLabel="Dismiss"
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Ionicons name="close" size={18} color={Colors.dark.textMuted} />
            </TouchableOpacity>
          </View>
        );
      case 'game':
        return (
          <GameCard
            game={item.game}
            onPress={handleGamePress}
            onDelete={confirmDeleteGame}
            isCompleted={item.isCompleted}
            reduceMotion={reduceMotionEnabled}
            entryIndex={item.entryIndex < MAX_ANIMATED_CARDS ? item.entryIndex : undefined}
          />
        );
      case 'upgrade':
        return (
          <UpgradeCard
            copy={hiddenGamesCopy(item.hiddenCount)}
            onPress={() => {
              setPaywallTrigger({ kind: 'history' });
              setShowPaywall(true);
            }}
            style={{ marginTop: 8 }}
          />
        );
    }
  }, [handleGamePress, confirmDeleteGame, reduceMotionEnabled, firstGamePending, openSample, openLeftoverConfirm, handleDismissLeftover]);

  const keyExtractor = useCallback((item: ListItem) => item.key, []);

  return (
    <View style={styles.container}>
      {showTrialBanner && (
        <UpgradeCard
          copy={trialUpgradeCopy(trialDaysRemaining)}
          onPress={() => setShowPaywall(true)}
          onDismiss={() => setTrialBannerDismissed(true)}
          dismissLabel="Dismiss trial reminder"
          style={{ marginHorizontal: 20, marginTop: 8 }}
        />
      )}
      <FlatList
        data={listData}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        style={styles.scrollView}
        contentContainerStyle={styles.listContent}
        initialNumToRender={8}
        maxToRenderPerBatch={5}
        windowSize={5}
        removeClippedSubviews={false}
      />

      {/* Actions */}
      <View style={styles.actions}>
        <Button
          onPress={handleCreateNewGame}
          title="+ New Game"
          variant="primary"
          fullWidth
          accessibilityHint="Creates a new poker game session"
        />
      </View>

      {/* Reminder ask */}
      <ReminderAskSheet
        visible={ask.visible}
        suggestion={ask.suggestion}
        onAccept={(times) => void ask.accept(times)}
        onNotNow={() => void ask.notNow()}
      />

      {/* Paywall Modal */}
      <PaywallModal
        visible={showPaywall}
        onClose={() => {
          setShowPaywall(false);
          setPaywallTrigger(undefined);
        }}
        trigger={paywallTrigger}
      />

      {/* Leftover games confirm */}
      <AppModal
        visible={leftoverModal.visible}
        onClose={closeLeftoverConfirm}
        dismissOnBackdrop={false}
        contentStyle={appModalStyles.centeredContent}
      >
        <Ionicons name="warning" size={48} color="#DE6170" style={styles.warningIcon} />
        <Text style={appModalStyles.title}>
          {leftoverModal.games.length === 1
            ? 'Delete 1 old game?'
            : `Delete ${leftoverModal.games.length} old games?`}
        </Text>
        <View style={styles.leftoverNames}>
          {leftoverModal.games.map((g) => (
            <Text key={g.id} style={styles.leftoverName} numberOfLines={1}>
              {g.name}
            </Text>
          ))}
        </View>
        <Text style={styles.deleteWarningText}>This can't be undone.</Text>
        <View style={styles.modalButtons}>
          <ModalButton variant="cancel" title="Cancel" onPress={closeLeftoverConfirm} />
          <ModalButton variant="destructive" title="Delete" onPress={handleClearLeftover} />
        </View>
      </AppModal>

      {/* Delete Confirmation Modal */}
      <AppModal
        visible={showDeleteConfirmation}
        onClose={() => setShowDeleteConfirmation(false)}
        dismissOnBackdrop={false}
        contentStyle={appModalStyles.centeredContent}
      >
        <Ionicons name="warning" size={48} color="#DE6170" style={styles.warningIcon} />
        <Text style={appModalStyles.title}>Delete Game?</Text>
        <Text style={styles.deleteWarningText}>
          Are you sure you want to delete "{gameToDelete?.name}"? This will remove all players,
          transactions, and settlements.
          {'\n\n'}This action cannot be undone.
        </Text>
        <View style={styles.modalButtons}>
          <ModalButton
            variant="cancel"
            title="Cancel"
            onPress={() => {
              setShowDeleteConfirmation(false);
              setGameToDelete(null);
            }}
          />
          <ModalButton
            variant="destructive"
            title="Delete"
            onPress={handleDeleteGameOnce}
          />
        </View>
      </AppModal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
  scrollView: {
    flex: 1,
  },
  listContent: {
    padding: 20,
  },

  // HUD section header
  hudHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
    gap: 10,
  },
  hudLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#2A2A2A',
  },
  hudLabel: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#B072BB',
    textTransform: 'uppercase',
    letterSpacing: 3,
  },
  // Leftover line
  leftoverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 12,
    backgroundColor: 'transparent',
  },
  leftoverText: {
    fontSize: 13,
    color: Colors.dark.textMuted,
    backgroundColor: 'transparent',
  },
  leftoverLink: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#B072BB',
    backgroundColor: 'transparent',
  },
  leftoverClose: {
    marginLeft: 'auto',
    backgroundColor: 'transparent',
  },
  leftoverNames: {
    alignSelf: 'stretch',
    marginBottom: 12,
    backgroundColor: 'transparent',
  },
  leftoverName: {
    fontSize: 15,
    fontWeight: 'bold',
    color: Colors.dark.textPrimary,
    textAlign: 'center',
    lineHeight: 22,
    backgroundColor: 'transparent',
  },
  // Empty state
  emptyState: {
    alignItems: 'center',
    paddingVertical: 28,
  },
  emptyIconRing: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  samplePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#B072BB',
    marginBottom: 12,
  },
  samplePillText: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#B072BB',
    backgroundColor: 'transparent',
  },
  emptyStateText: {
    fontSize: 14,
    color: Colors.dark.textMuted,
    letterSpacing: 0.5,
  },
  emptyStateSubtext: {
    fontSize: 11,
    color: 'rgba(176,114,187,0.3)',
    letterSpacing: 2,
    marginTop: 4,
    fontFamily: 'SpaceMono',
  },

  // Actions bar
  actions: {
    paddingVertical: 16,
    borderTopWidth: 1,
    borderTopColor: '#1E1E1E',
  },

  // Modal
  warningIcon: {
    marginBottom: 16,
  },
  deleteWarningText: {
    fontSize: 15,
    color: Colors.dark.textPrimary,
    opacity: 0.8,
    marginBottom: 24,
    textAlign: 'center',
    lineHeight: 22,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
    backgroundColor: 'transparent',
  },
});
