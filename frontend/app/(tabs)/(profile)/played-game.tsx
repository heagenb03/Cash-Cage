import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useGame } from '@/contexts/GameContext';
import GameSummaryContent from '@/components/summary/GameSummaryContent';
import Button from '@/components/Button';
import PaywallModal from '@/components/PaywallModal';
import { useAuth } from '@/contexts/AuthContext';
import { useTrackScreen } from '@/hooks/useTrackScreen';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { FREE_HISTORY_LIMIT, visibleHistoryIds } from '@/utils/tierLimits';
import SummaryEmptyState from '@/components/summary/SummaryEmptyState';

/**
 * A completed game opened from the Account page. Reads the game by id from `games`
 * and never touches `activeGame`, which a live game on the Home tab depends on.
 * Read-only: no Reopen here. A missing id (game deleted) leaves this screen via the
 * stack-scoped navigation, not the global router: `router.back()` acts on whichever
 * navigator is focused, which may be the Home tab when the delete came from there.
 */
export default function PlayedGameScreen() {
  const { gameId } = useLocalSearchParams<{ gameId?: string }>();
  const { games, loadedUid } = useGame();
  const { user, isPro, tierKnown } = useAuth();
  const navigation = useNavigation();
  const nav = useGuardedRouter();
  const openActivity = useSingleFlight(
    () => nav.push({ pathname: '/played-game-activity', params: { gameId } } as any),
    { navigates: true },
  );
  useTrackScreen('played_game_viewed');
  const [showPaywall, setShowPaywall] = useState(false);

  // A cold-start deep link can land before this account's games have loaded.
  const gamesLoaded = loadedUid !== null && loadedUid === user?.uid;
  const game = games.find(g => g.id === gameId);

  useEffect(() => {
    if (gamesLoaded && !game && navigation.canGoBack()) navigation.goBack();
  }, [gamesLoaded, game, navigation]);

  if (!gamesLoaded) return <SummaryEmptyState label="Loading game" icon="hourglass-outline" />;
  // Never blank: if goBack could not run, the stale screen still says why.
  if (!game) return <SummaryEmptyState label="Game not found" icon="game-controller-outline" />;
  // Unknown tier is "don't know yet", never the lock: a Pro user must not see it flash.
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
  return <GameSummaryContent game={game} allowReopen={false} onOpenActivity={openActivity} />;
}
