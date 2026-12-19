/**
 * Loads /sharedGames/{shareId} for app/g/[shareId].tsx and keeps it current.
 *
 * bug-769: the host can reopen and re-complete a game after the link was sent,
 * and the doc is republished in place. A recipient who already has this page
 * open gets the new payouts in two ways:
 *  - FOREGROUND: the app returning to 'active' refetches silently (no spinner).
 *  - PULL: refresh() refetches with `refreshing` true for the RefreshControl.
 *  - RECONNECT: isOnline turning true refetches silently.
 * The two silent paths also run from the "Couldn't load" screen, so a link opened
 * offline recovers without the recipient leaving and reopening it. A failed
 * FOREGROUND refetch retries once after FOREGROUND_RETRY_MS: right after an iOS
 * resume Firestore can still be reconnecting and reject getDoc as offline.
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

/** One retry of a failed foreground refetch, after Firestore has had time to reconnect. */
export const FOREGROUND_RETRY_MS = 3000;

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
  isOnline: boolean,
): { state: SharedGameLoadState; refreshing: boolean; refresh: () => void } {
  const [state, setState] = useState<SharedGameLoadState>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const seqRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearRetry = () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
  };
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
      clearRetry();
    };
  }, [shareId, canView]);

  // mode: 'pull' shows the spinner and runs only on a shown page; 'silent' (foreground,
  // reconnect) also runs from the error screen; 'foreground' is silent plus one retry.
  const refetch = useCallback(
    (mode: 'pull' | 'silent' | 'foreground') => {
      const status = stateRef.current.status;
      const allowed = status === 'ready' || (mode !== 'pull' && status === 'error');
      if (!shareId || !canView || !allowed) return;
      clearRetry();
      const seq = ++seqRef.current;
      if (mode === 'pull') setRefreshing(true);
      fetchSharedGame(shareId)
        .then(doc => {
          if (seq !== seqRef.current) return;
          setState(stateForDoc(doc));
          setRefreshing(false);
        })
        .catch(() => {
          // Keep what is shown: a flaky refetch must not blank a good summary.
          if (seq !== seqRef.current) return;
          setRefreshing(false);
          if (mode === 'foreground') {
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              refetchRef.current('silent');
            }, FOREGROUND_RETRY_MS);
          }
        });
    },
    [shareId, canView],
  );
  // The retry timer calls the latest refetch, not the one captured when it was set.
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active') refetch('foreground');
    });
    return () => sub.remove();
  }, [refetch]);

  // Reconnect: only on a false -> true change, never on mount.
  const wasOnlineRef = useRef(isOnline);
  useEffect(() => {
    if (isOnline && !wasOnlineRef.current) refetch('silent');
    wasOnlineRef.current = isOnline;
  }, [isOnline, refetch]);

  const refresh = useCallback(() => refetch('pull'), [refetch]);

  return { state, refreshing, refresh };
}
