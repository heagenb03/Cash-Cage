import React, { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { View } from '@/components/Themed';
import { useGame } from '@/contexts/GameContext';
import { GameCurrencyScope, useCurrency } from '@/contexts/CurrencyContext';
import ActivityLogView from '@/components/activity/ActivityLogView';
import SummaryEmptyState from '@/components/summary/SummaryEmptyState';
import { useTrackScreen } from '@/hooks/useTrackScreen';
import { resolveTolerance } from '@/constants/Tolerances';
import { computeGameStats } from '@/utils/gameStats';
import type { Game } from '@/types/game';

/**
 * The activity log of the open game, pushed from the active screen and from the summary.
 * Both read `activeGame`; a completed game opened from Account uses played-game-activity.
 */
export default function GameActivityScreen() {
  const { activeGame } = useGame();
  return (
    <GameCurrencyScope game={activeGame}>
      <GameActivityBody game={activeGame} />
    </GameCurrencyScope>
  );
}

// Must not call useCurrency() in the component above: the scope only affects descendants.
function GameActivityBody({ game }: { game: Game | null }) {
  const { formatAmount, currency } = useCurrency();
  // `game.players` is mutated in place, so its reference says nothing about renames.
  const players = useMemo(() => (game?.players ?? []).map(p => ({ id: p.id, name: p.name })), [game]);
  useTrackScreen('activity_log_opened', { where: game?.status === 'completed' ? 'summary' : 'active' });

  const stats = game ? computeGameStats(game, resolveTolerance(game.imbalanceTolerance, currency)) : null;

  if (!game || !stats) {
    return (
      <View style={styles.container}>
        <View style={styles.centered}>
          <SummaryEmptyState label="No active game" icon="game-controller-outline" />
        </View>
      </View>
    );
  }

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
  centered: { flex: 1, justifyContent: 'center' },
});
