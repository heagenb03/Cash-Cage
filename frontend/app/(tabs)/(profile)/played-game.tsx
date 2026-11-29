import React, { useEffect } from 'react';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useGame } from '@/contexts/GameContext';
import GameSummaryContent from '@/components/summary/GameSummaryContent';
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
  const { games } = useGame();
  const navigation = useNavigation();

  const game = games.find(g => g.id === gameId);

  useEffect(() => {
    if (!game && navigation.canGoBack()) navigation.goBack();
  }, [game, navigation]);

  // Never blank: if goBack could not run, the stale screen still says why.
  if (!game) return <SummaryEmptyState label="Game not found" icon="game-controller-outline" />;
  return <GameSummaryContent game={game} allowReopen={false} />;
}
