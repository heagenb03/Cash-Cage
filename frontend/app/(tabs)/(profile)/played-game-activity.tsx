import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { View } from '@/components/Themed';
import { useGame } from '@/contexts/GameContext';
import { useAuth } from '@/contexts/AuthContext';
import { GameCurrencyScope, useCurrency } from '@/contexts/CurrencyContext';
import ActivityLogView from '@/components/activity/ActivityLogView';
import Button from '@/components/Button';
import PaywallModal from '@/components/PaywallModal';
import SummaryEmptyState from '@/components/summary/SummaryEmptyState';
import { useTrackScreen } from '@/hooks/useTrackScreen';
import { FREE_HISTORY_LIMIT, visibleHistoryIds } from '@/utils/tierLimits';
import { resolveTolerance } from '@/constants/Tolerances';
import { computeGameStats } from '@/utils/gameStats';
import type { Game } from '@/types/game';

/**
 * The activity log of a completed game opened from the Account page. Mirrors played-game.tsx:
 * the game comes from `games` by id, never from `activeGame`, and a game outside the free
 * history window shows the same lock instead of its log.
 */
export default function PlayedGameActivityScreen() {
  const { gameId } = useLocalSearchParams<{ gameId?: string }>();
  const { games, loadedUid } = useGame();
  const { user, isPro, tierKnown } = useAuth();
  const navigation = useNavigation();
  const [showPaywall, setShowPaywall] = useState(false);

  const gamesLoaded = loadedUid !== null && loadedUid === user?.uid;
  const game = games.find(g => g.id === gameId);

  useEffect(() => {
    if (gamesLoaded && !game && navigation.canGoBack()) navigation.goBack();
  }, [gamesLoaded, game, navigation]);

  if (!gamesLoaded) return <SummaryEmptyState label="Loading game" icon="hourglass-outline" />;
  if (!game) return <SummaryEmptyState label="Game not found" icon="game-controller-outline" />;
  if (!tierKnown) return <SummaryEmptyState label="Loading game" icon="hourglass-outline" />;

  if (!isPro && !visibleHistoryIds(games, isPro).has(game.id)) {
    const message = `Free accounts can open their ${FREE_HISTORY_LIMIT} most recent games. Upgrade to open every game.`;
    return (
      <View style={{ paddingHorizontal: 20 }}>
        <SummaryEmptyState label={message} icon="lock-closed-outline" />
        <Button title="Upgrade" onPress={() => setShowPaywall(true)} fullWidth />
        <PaywallModal
          visible={showPaywall}
          onClose={() => setShowPaywall(false)}
          trigger={{ kind: 'history' }}
        />
      </View>
    );
  }

  return (
    <GameCurrencyScope game={game}>
      <PlayedGameActivityBody game={game} />
    </GameCurrencyScope>
  );
}

// Must not call useCurrency() in the component above: the scope only affects descendants.
function PlayedGameActivityBody({ game }: { game: Game }) {
  const { formatAmount, currency } = useCurrency();
  const players = useMemo(() => game.players.map(p => ({ id: p.id, name: p.name })), [game]);
  const stats = computeGameStats(game, resolveTolerance(game.imbalanceTolerance, currency));
  useTrackScreen('activity_log_opened', { where: 'played' });

  return (
    <View style={styles.container}>
      <ActivityLogView
        gameName={game.name}
        entries={game.activity ?? []}
        players={players}
        formatAmount={formatAmount}
        stats={stats}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // paddingTop 20 matches the summary list's content inset; the list adds the horizontal 20 itself.
  container: { flex: 1, backgroundColor: '#0A0A0A', paddingTop: 20 },
});
