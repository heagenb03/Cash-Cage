/**
 * Loads /sharedGames/{shareId} for app/g/[shareId].tsx and keeps it current.
 *
 * bug-769: the host can reopen and re-complete a game after the link was sent,
 * and the doc is republished in place. A recipient who already has this page
 * open gets the new payouts in two ways:
 *  - FOREGROUND: the app returning to 'active' refetches silently (no spinner).
 *  - PULL: refresh() refetches with `refreshing` true for the RefreshControl.
 *
 * A refresh never trades a shown summary for the "Couldn't load" screen: a
 * rejected refetch keeps the current state. null (deleted or TTL-expired) and a
 * newer schema DO replace it, because the payouts on screen are no longer valid
 * or no longer the latest.
 *
 * Every fetch takes a sequence number and applies only if it is still the
 * latest, so a slow response can never overwrite a newer one. Unmount and a
 * shareId change invalidate whatever is in flight.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { fetchSharedGame, SharedGameDoc } from '@/services/sharedGameService';
import { SHARED_GAME_SCHEMA } from '@/utils/sharedGameSnapshot';

export type SharedGameLoadState =
  | { status: 'loading' }
  | { status: 'ready'; doc: SharedGameDoc }
  | { status: 'missing' }
  | { status: 'error' }
  | { status: 'outdated' };

function stateForDoc(doc: SharedGameDoc | null): SharedGameLoadState {
  if (!doc) return { status: 'missing' };
  // Installed builds are not upgradable on demand. A snapshot written by a
  // NEWER build may hold a shape this one cannot draw.
  if (doc.schema > SHARED_GAME_SCHEMA) return { status: 'outdated' };
  return { status: 'ready', doc };
}

export function useSharedGameDoc(
  shareId: string | null,
  canView: boolean,
): { state: SharedGameLoadState; refreshing: boolean; refresh: () => void } {
  const [state, setState] = useState<SharedGameLoadState>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const seqRef = useRef(0);
  // Read by the AppState handler and refresh(), so neither re-subscribes per state.
  const stateRef = useRef(state);
  stateRef.current = state;

  // Initial load, and again whenever the id or the sign-in gate changes.
  useEffect(() => {
    if (!shareId || !canView) return;
    const seq = ++seqRef.current;
    setState({ status: 'loading' });
    setRefreshing(false);
    fetchSharedGame(shareId)
      .then(doc => {
        if (seq === seqRef.current) setState(stateForDoc(doc));
      })
      .catch(() => {
        if (seq === seqRef.current) setState({ status: 'error' });
      });
    return () => {
      // Invalidate this fetch and any refresh started under this id.
      seqRef.current++;
    };
  }, [shareId, canView]);

  const refetch = useCallback(
    (showSpinner: boolean) => {
      if (!shareId || !canView || stateRef.current.status !== 'ready') return;
      const seq = ++seqRef.current;
      if (showSpinner) setRefreshing(true);
      fetchSharedGame(shareId)
        .then(doc => {
          if (seq !== seqRef.current) return;
          setState(stateForDoc(doc));
          setRefreshing(false);
        })
        .catch(() => {
          // Keep what is shown: a flaky refetch must not blank a good summary.
          if (seq === seqRef.current) setRefreshing(false);
        });
    },
    [shareId, canView],
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active') refetch(false);
    });
    return () => sub.remove();
  }, [refetch]);

  const refresh = useCallback(() => refetch(true), [refetch]);

  return { state, refreshing, refresh };
}
