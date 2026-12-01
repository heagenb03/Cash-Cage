import { useCallback, useEffect, useRef } from 'react';
import { loadSavedPlayers, type SavedPlayer } from '@/services/savedPlayersService';

/**
 * `loadSavedPlayers` for a screen, with an abort signal it owns. The remote half waits for a
 * server snapshot (bug-576), which can take as long as the device is offline, so every wait
 * is cancelled when it is no longer wanted: a new `load` aborts the previous one, a uid
 * change or unmount aborts the last, and `abort()` lets a focus effect cancel on blur.
 * `load` resolves with the local list (undefined without a uid); `onRemote` gets the merged
 * list unless the load was aborted first.
 */
export function useSavedPlayersLoad(uid: string | null): {
  load: (onRemote: (players: SavedPlayer[]) => void) => Promise<SavedPlayer[] | undefined>;
  abort: () => void;
} {
  const controllerRef = useRef<AbortController | null>(null);

  const abort = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  useEffect(() => abort, [uid, abort]);

  const load = useCallback(
    (onRemote: (players: SavedPlayer[]) => void): Promise<SavedPlayer[] | undefined> => {
      if (!uid) return Promise.resolve(undefined);
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      return loadSavedPlayers(uid, onRemote, controller.signal);
    },
    [uid],
  );

  return { load, abort };
}
