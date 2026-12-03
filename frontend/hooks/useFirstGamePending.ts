import { useAuth } from '@/contexts/AuthContext';
import { useGame } from '@/contexts/GameContext';
import { isFirstGamePending } from '@/utils/firstGame';

export function useFirstGamePending(): boolean {
  const { games, loading, loadedUid, remoteSettled } = useGame();
  const { user } = useAuth();
  return isFirstGamePending({ uid: user?.uid ?? null, games, loading, loadedUid, remoteSettled });
}
