import type { Game } from '@/types/game';

export interface FirstGameInput {
  uid: string | null;
  games: readonly Game[];
  loading: boolean;
  loadedUid: string | null;
  remoteSettled: boolean;
}

/**
 * True only once this account's games are fully known (local load done AND the first
 * remote merge landed) and none is completed. Before the merge a returning user on a new
 * device has 0 local games, so remoteSettled gates it.
 */
export function isFirstGamePending(input: FirstGameInput): boolean {
  const { uid, games, loading, loadedUid, remoteSettled } = input;
  if (!uid || loading || loadedUid !== uid || !remoteSettled) return false;
  return !games.some((g) => g.status === 'completed');
}

/** Pass ALL players (completed included): "No players yet" also shows when all are completed. */
export function showEmptyGameSampleCard(pending: boolean, playerCount: number): boolean {
  return pending && playerCount === 0;
}
