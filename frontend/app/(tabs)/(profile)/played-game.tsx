import React, { useEffect } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useGame } from '@/contexts/GameContext';
import GameSummaryContent from '@/components/summary/GameSummaryContent';

/**
 * A completed game opened from the Account page. Reads the game by id from `games`
 * and never touches `activeGame`, which a live game on the Home tab depends on.
 * Read-only: no Reopen here.
 */
export default function PlayedGameScreen() {
  const { gameId } = useLocalSearchParams<{ gameId?: string }>();
  const { games } = useGame();
  const router = useRouter();

  const game = games.find(g => g.id === gameId);

  useEffect(() => {
    if (!game) router.back();
  }, [game, router]);

  if (!game) return null;
  return <GameSummaryContent game={game} allowReopen={false} />;
}
