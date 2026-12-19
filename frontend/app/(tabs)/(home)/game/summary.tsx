import React from 'react';
import { StyleSheet } from 'react-native';
import { View } from '@/components/Themed';
import { useGame } from '@/contexts/GameContext';
import SummaryEmptyState from '@/components/summary/SummaryEmptyState';
import GameSummaryContent from '@/components/summary/GameSummaryContent';
import { useSummaryBackToGames } from '@/hooks/useSummaryBackToGames';

export default function GameSummaryScreen() {
  const { activeGame } = useGame();
  // Android back goes to Games like Done, never onto the active screen of a finished game (bug-785).
  useSummaryBackToGames();

  if (!activeGame) {
    return (
      <View style={styles.container}>
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <SummaryEmptyState label="No active game" icon="game-controller-outline" />
        </View>
      </View>
    );
  }

  return <GameSummaryContent game={activeGame} allowReopen />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
});
