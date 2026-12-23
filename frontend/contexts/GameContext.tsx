import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { Game } from '@/types/game';
import { GameService } from '@/services/gameService';
import { StorageService } from '@/services/storageService';
import { loadSavedPlayers } from '@/services/savedPlayersService';
import { restartFirestoreNetwork } from '@/services/firebaseService';
import { SyncService, withStorageLock, LinkReceipt } from '@/services/syncService';
import type { EntryRef } from '@/utils/linkPastGames';
import { useAuth } from '@/contexts/AuthContext';
import { useNetwork } from '@/contexts/NetworkContext';
import { useGameDefaults } from '@/contexts/GameDefaultsContext';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useForegroundRefresh } from '@/hooks/useForegroundRefresh';
import { mergeQuietRefresh, sameGameContent } from '@/utils/gameContent';

interface GameContextType {
  games: Game[];
  activeGame: Game | null;
  loading: boolean;
  /**
   * False from the start of a load for a NEW uid until its first background Firestore
   * merge finishes (any outcome) or REMOTE_SETTLE_TIMEOUT_MS passes. True when signed out.
   * Same-uid reloads (reconnect, refreshGames) never set it back to false.
   */
  remoteSettled: boolean;
  /**
   * The uid whose LOCAL games load has finished (the merge is remoteSettled's job).
   * Null from a uid change until that uid's local load lands, so a consumer can tell
   * the previous account's games from the current account's.
   */
  loadedUid: string | null;
  createGame: (name: string) => Promise<Game>;
  setActiveGame: (gameId: string | null) => void;
  updateGame: (game: Game) => Promise<void>;
  /** Applies an account currency change to stored games (see SyncService.stampCurrencyForChange). */
  stampCurrencyForChange: (oldCurrency: string, newCurrency: string) => Promise<number>;
  /** Links past entries to a saved player (see SyncService.linkEntries). */
  linkPastEntries: (savedPlayerId: string, refs: EntryRef[], livingIds: ReadonlySet<string> | null) => Promise<LinkReceipt>;
  /** Undoes a link; resolves to the number of distinct games written. */
  undoLinkPastEntries: (receipt: LinkReceipt) => Promise<number>;
  deleteGame: (gameId: string) => Promise<void>;
  refreshGames: () => Promise<void>;
}

/** Upper bound on how long the profile waits for the first merge when the fetch hangs. */
export const REMOTE_SETTLE_TIMEOUT_MS = 10_000;

/** How long a reconnect reload waits for a server answer before restarting Firestore's network. */
export const RECONNECT_RESTART_AFTER_MS = 1_000;

const GameContext = createContext<GameContextType | undefined>(undefined);

export function GameProvider({ children }: { children: ReactNode }) {
  const [games, setGames] = useState<Game[]>([]);
  const [activeGame, setActiveGameState] = useState<Game | null>(null);
  const [loading, setLoading] = useState(true);
  const [remoteSettled, setRemoteSettled] = useState(false);
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  // The uid the remoteSettled flag currently belongs to (undefined = none yet), so a
  // same-uid reload leaves it alone, plus the safety timeout for a hanging fetch.
  const settledUidRef = useRef<string | null | undefined>(undefined);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { user } = useAuth();
  const { isOnline } = useNetwork();
  const { defaultCashUnit, defaultSettlementMode, defaultTolerance, defaultBuyIn } = useGameDefaults();
  const { currency, currencyReady } = useCurrency();
  const uid = user?.uid ?? null;
  const abortRef = useRef<AbortController | null>(null);
  const prevUidRef = useRef<string | null | undefined>(undefined); // undefined = not yet initialized
  const gamesRef = useRef<Game[]>([]);
  const activeGameRef = useRef<Game | null>(null);
  // Track previous online state so we can detect offline -> online transitions
  const wasOfflineRef = useRef(false);
  // Debounce timer for re-sync on reconnect
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Signed-in loads whose background merge has not settled. A foreground refresh is
  // skipped while this is above 0; the uid effect resets it (an aborted load never settles).
  const remoteLoadsInFlightRef = useRef(0);

  // Keep refs in sync with state for reading in callbacks
  useEffect(() => { gamesRef.current = games; }, [games]);
  useEffect(() => { activeGameRef.current = activeGame; }, [activeGame]);

  // ---------------------------------------------------------------------------
  // loadGames — reads from AsyncStorage immediately (offline-first), then
  // kicks off a background Firestore sync when signed in. The remote merge
  // result updates the UI transparently via onRemoteUpdate.
  // ---------------------------------------------------------------------------

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const loadGames = useCallback(async (
    currentUid: string | null,
    signal?: AbortSignal,
    onServerAnswer?: () => void,
    options?: { quiet?: boolean; startGames?: readonly Game[] },
  ) => {
    // Quiet (foreground refresh): no loading toggle, no re-apply of the local snapshot
    // (state already holds it), and unchanged games keep their objects, so the open game
    // and anything seeded from it stay as they are.
    const quiet = options?.quiet === true;
    // Games state when the quiet refresh began: anything whose object changed since is a
    // local edit the merge may not have seen, and keeps the state copy (mergeQuietRefresh).
    const startGames = options?.startGames ?? [];
    let inFlight = false;
    const releaseInFlight = () => {
      if (!inFlight) return;
      inFlight = false;
      remoteLoadsInFlightRef.current = Math.max(0, remoteLoadsInFlightRef.current - 1);
    };
    try {
      if (!quiet) setLoading(true);

      // Every load path passes this, so a reconnect load still settles the flag when the
      // first load's fetch hung offline. Ignored once the flag belongs to another uid.
      const onRemoteSettled = () => {
        releaseInFlight();
        onServerAnswer?.();
        if (settledUidRef.current !== currentUid) return;
        clearSettleTimer();
        setRemoteSettled(true);
      };

      if (currentUid) {
        inFlight = true;
        remoteLoadsInFlightRef.current += 1;
      }
      const localGames = await SyncService.loadGames(currentUid, (mergedGames) => {
        // Background Firestore sync completed — refresh UI with merged data
        if (quiet) {
          setGames(prev => mergeQuietRefresh(prev, mergedGames, startGames));
          setActiveGameState(prev => {
            if (!prev) return null;
            if (startGames.find(g => g.id === prev.id) !== prev) return prev;
            const merged = mergedGames.find(g => g.id === prev.id);
            if (!merged) return null;
            return sameGameContent(prev, merged) ? prev : merged;
          });
          return;
        }
        setGames(mergedGames);
        setActiveGameState(prev =>
          prev ? (mergedGames.find(g => g.id === prev.id) ?? null) : null,
        );
      }, signal, onRemoteSettled);

      if (signal?.aborted || quiet) return;

      setGames(localGames);
      setLoadedUid(currentUid);

      const activeGameId = await StorageService.loadActiveGameId();
      if (activeGameId) {
        const active = localGames.find(g => g.id === activeGameId);
        setActiveGameState(active ?? null);
      }
    } catch (error) {
      // SyncService.loadGames rejects only before its background merge starts, so that
      // merge will never settle this load.
      releaseInFlight();
      if (signal?.aborted) return;
      console.error('GameContext: error loading games', error);
      if (quiet) return;
      // The load is over even though it failed: let loadedUid gates (played-game, Account)
      // show whatever games state exists instead of waiting forever.
      setLoadedUid(currentUid);
    } finally {
      if (!signal?.aborted && !quiet) {
        setLoading(false);
      }
    }
  }, [clearSettleTimer]);

  // Re-load whenever uid changes (sign-in, sign-out, or initial mount).
  // On user switch: clear local storage so the new user starts with a clean
  // slate (the background Firestore sync will populate their actual games).
  // On sign-out: local storage is cleared so the next sign-in sees no stale data.
  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const prevUid = prevUidRef.current;
    prevUidRef.current = uid;
    remoteLoadsInFlightRef.current = 0;

    // remoteSettled belongs to a uid. Signed out has no merge to wait for. A new uid
    // holds it false until its merge reports or the timeout releases it (a fetch that
    // hangs instead of rejecting must not hold the profile forever).
    if (settledUidRef.current !== uid) {
      settledUidRef.current = uid;
      setLoadedUid(null);
      clearSettleTimer();
      if (uid === null) {
        setRemoteSettled(true);
      } else {
        setRemoteSettled(false);
        settleTimerRef.current = setTimeout(() => {
          settleTimerRef.current = null;
          setRemoteSettled(true);
        }, REMOTE_SETTLE_TIMEOUT_MS);
      }
    }

    (async () => {
      // Clear local game data whenever the signed-in user changes.
      // Skip on initial mount (prevUid === undefined) to avoid an unnecessary clear.
      if (prevUid !== undefined && prevUid !== uid) {
        setGames([]);
        setActiveGameState(null);
        SyncService.clearPendingMutations();
        try {
          // Under the storage lock so it runs after any in-flight merge's write, not before.
          await withStorageLock(() => StorageService.clearAll());
        } catch (err) {
          console.warn('GameContext: failed to clear storage on user switch', err);
        }
      }

      if (!controller.signal.aborted) {
        loadGames(uid, controller.signal);
        // Fills saved_player_names:<uid> for offline starts (bug-556); aborted with the load.
        if (uid) loadSavedPlayers(uid, undefined, controller.signal).catch(() => {});
      }
    })();

    return () => {
      controller.abort();
    };
  }, [uid, loadGames, clearSettleTimer]);

  // Unmount only: a uid change is handled above (the timer is re-armed or cleared there).
  // Also forgets the uid so a StrictMode remount re-arms the timer instead of losing it.
  useEffect(() => () => {
    clearSettleTimer();
    settledUidRef.current = undefined;
  }, [clearSettleTimer]);

  // Re-sync from Firestore when connectivity is restored after an offline period.
  // Uses a 2-second debounce to let the connection fully stabilise before fetching.
  // If the games fetch has no server answer RECONNECT_RESTART_AFTER_MS after the reload
  // starts, it restarts Firestore's network, which resets the stream retry backoff
  // (otherwise the reload waits 10-44 s for Firestore's own retry). A connection that
  // already came back is left alone: a restart would resend its unacknowledged writes,
  // and increment() writes are not safe to resend. The reload's listeners survive a
  // restart, so nothing reloads after it. Spec 2026-12-01-reconnect-network-restart.
  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      return;
    }

    // isOnline just became true — only re-sync if we were previously offline
    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;

      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }

      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!uid) return;
        // Read the signal at fire time: a uid switch during the debounce aborts it.
        const signal = abortRef.current?.signal;
        let serverAnswered = false;
        loadGames(uid, signal, () => {
          serverAnswered = true;
        });
        loadSavedPlayers(uid, undefined, signal).catch(() => {});
        reconnectRestartTimerRef.current = setTimeout(() => {
          reconnectRestartTimerRef.current = null;
          if (serverAnswered || signal?.aborted) return;
          void restartFirestoreNetwork();
        }, RECONNECT_RESTART_AFTER_MS);
      }, 2000);
    }

    return () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (reconnectRestartTimerRef.current) {
        clearTimeout(reconnectRestartTimerRef.current);
        reconnectRestartTimerRef.current = null;
      }
    };
  }, [isOnline, uid, loadGames]);

  // Re-fetch games when the app returns from at least 30 s in the background, so a change
  // made on another device shows without a Reload. Offline returns are left to the
  // reconnect effect above. Spec 2026-12-23-games-foreground-refresh-design.
  useForegroundRefresh({
    enabled: !!uid && isOnline,
    onRefresh: () => {
      if (!uid || remoteLoadsInFlightRef.current > 0) return;
      console.info('GameContext: foreground refresh');
      const signal = abortRef.current?.signal;
      loadGames(uid, signal, undefined, { quiet: true, startGames: gamesRef.current });
      loadSavedPlayers(uid, undefined, signal).catch(() => {});
    },
  });

  // ---------------------------------------------------------------------------
  // CRUD operations — update React state immediately, then persist via
  // SyncService (AsyncStorage + fire-and-forget Firestore when signed in).
  // ---------------------------------------------------------------------------

  const createGame = useCallback(async (name: string): Promise<Game> => {
    const newGame = GameService.createGame(name, {
      cashUnit: defaultCashUnit,
      settlementMode: defaultSettlementMode,
      tolerance: defaultTolerance,
      buyIn: defaultBuyIn,
      // Never stamp a guessed currency: before the account's currency resolves,
      // `currency` is only DEFAULT_CURRENCY. An unstamped game falls back to the
      // account currency at read time.
      currency: currencyReady ? currency : undefined,
    });
    setGames(prev => [...prev, newGame]);
    await SyncService.saveGame(uid, newGame);
    setActiveGameState(newGame);
    await StorageService.saveActiveGameId(newGame.id);
    return newGame;
  }, [uid, defaultCashUnit, defaultSettlementMode, defaultTolerance, defaultBuyIn, currency, currencyReady]);

  const setActiveGame = useCallback(async (gameId: string | null) => {
    if (gameId) {
      const game = gamesRef.current.find(g => g.id === gameId) ?? null;
      setActiveGameState(game);
    } else {
      setActiveGameState(null);
    }
    await StorageService.saveActiveGameId(gameId);
  }, []);

  const updateGame = useCallback(async (updatedGame: Game) => {
    const freshGame = { ...updatedGame };
    setGames(prev => prev.map(g => (g.id === updatedGame.id ? freshGame : g)));
    setActiveGameState(prev =>
      prev?.id === updatedGame.id ? freshGame : prev,
    );
    await SyncService.saveGame(uid, freshGame);
  }, [uid]);

  // Called before the account currency changes: active games take the NEW
  // currency, other unstamped games the OLD one (GameService.currencyAfterChange).
  // SyncService does the work as one locked read-modify-write over FRESH storage,
  // so a background merge or an edit that landed after any in-memory snapshot is
  // kept. The result is folded into state by id with functional updaters, applying
  // the same rule to the in-memory copy; nothing else in state is replaced.
  const stampCurrencyForChange = useCallback(async (oldCurrency: string, newCurrency: string): Promise<number> => {
    const stamped = await SyncService.stampCurrencyForChange(uid, oldCurrency, newCurrency);
    if (stamped.length === 0) return 0;
    const ids = new Set(stamped.map(g => g.id));
    const apply = (g: Game): Game => {
      if (!ids.has(g.id)) return g;
      const currency = GameService.currencyAfterChange(g, oldCurrency, newCurrency);
      return currency === undefined ? g : { ...g, currency };
    };
    setGames(prev => prev.map(apply));
    setActiveGameState(prev => (prev ? apply(prev) : prev));
    return stamped.length;
  }, [uid]);

  // Folds a link or an undo into state per entry, with functional updaters: only the
  // named entries' savedPlayerId changes, so an in-memory edit made while the locked
  // write ran is kept (same approach as stampCurrencyForChange above).
  const applyEntryChanges = useCallback((changes: { ref: EntryRef; value: string | undefined }[]) => {
    const byGame = new Map<string, Map<string, string | undefined>>();
    for (const c of changes) {
      const m = byGame.get(c.ref.gameId) ?? new Map<string, string | undefined>();
      m.set(c.ref.playerId, c.value);
      byGame.set(c.ref.gameId, m);
    }
    const apply = (g: Game): Game => {
      const m = byGame.get(g.id);
      if (!m) return g;
      return {
        ...g,
        players: g.players.map(p => {
          if (!m.has(p.id)) return p;
          const value = m.get(p.id);
          if (value === undefined) {
            const { savedPlayerId: _removed, ...rest } = p;
            return rest as typeof p;
          }
          return { ...p, savedPlayerId: value };
        }),
      };
    };
    setGames(prev => prev.map(apply));
    setActiveGameState(prev => (prev ? apply(prev) : prev));
  }, []);

  const linkPastEntries = useCallback(async (
    savedPlayerId: string,
    refs: EntryRef[],
    livingIds: ReadonlySet<string> | null,
  ): Promise<LinkReceipt> => {
    const receipt = await SyncService.linkEntries(uid, savedPlayerId, refs, livingIds);
    if (receipt.changed.length > 0) {
      applyEntryChanges(receipt.changed.map(c => ({ ref: c.ref, value: savedPlayerId })));
    }
    return receipt;
  }, [uid, applyEntryChanges]);

  const undoLinkPastEntries = useCallback(async (receipt: LinkReceipt): Promise<number> => {
    const written = await SyncService.undoLink(uid, receipt);
    if (written.length === 0) return 0;
    // Only entries the write actually restored: the stored copy no longer carries the link.
    const writtenById = new Map(written.map(g => [g.id, g]));
    const restored = receipt.changed.filter(c => {
      const p = writtenById.get(c.ref.gameId)?.players.find(x => x.id === c.ref.playerId);
      return p !== undefined && p.savedPlayerId === c.previous;
    });
    applyEntryChanges(restored.map(c => ({ ref: c.ref, value: c.previous })));
    return written.length;
  }, [uid, applyEntryChanges]);

  const deleteGame = useCallback(async (gameId: string) => {
    // Resolve the share id BEFORE filtering the game out — after that line the
    // game, and its shareId with it, is gone from state. gamesRef rather than
    // the `games` state for the same reason activeGameRef is used below: this
    // file keeps both refs in sync precisely so callbacks can read them without
    // taking a dependency that rebuilds the callback on every game edit.
    const shareId = gamesRef.current.find(g => g.id === gameId)?.shareId;
    setGames(prev => prev.filter(g => g.id !== gameId));
    if (activeGameRef.current?.id === gameId) {
      setActiveGameState(null);
      await StorageService.saveActiveGameId(null);
    }
    await SyncService.deleteGame(uid, gameId, shareId);
  }, [uid]);

  const refreshGames = useCallback(async () => {
    await loadGames(uid, abortRef.current?.signal);
  }, [uid, loadGames]);

  return (
    <GameContext.Provider
      value={{
        games,
        activeGame,
        loading,
        remoteSettled,
        loadedUid,
        createGame,
        setActiveGame,
        updateGame,
        stampCurrencyForChange,
        linkPastEntries,
        undoLinkPastEntries,
        deleteGame,
        refreshGames,
      }}
    >
      {children}
    </GameContext.Provider>
  );
}

export function useGame() {
  const context = useContext(GameContext);
  if (context === undefined) {
    throw new Error('useGame must be used within a GameProvider');
  }
  return context;
}
