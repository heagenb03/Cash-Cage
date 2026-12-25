import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { StyleSheet, TouchableOpacity, Share, ActivityIndicator } from 'react-native';
import { Text, View } from '@/components/Themed';
import { useGame } from '@/contexts/GameContext';
import { useFocusEffect } from 'expo-router';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { useHelp } from '@/contexts/HelpContext';
import { useAuth } from '@/contexts/AuthContext';
import HelpSheet from '@/components/HelpSheet';
import { getSummaryTopicIds, getTopicsByIds } from '@/constants/helpTopics';
import { GameService } from '@/services/gameService';
import { getSettlements, calculateBankerSettlements, isFallbackSource, isNothingToSettle, SOLVER_TIMEOUT_SENTINEL } from '@/services/settlementService';
import { Game, PlayerBalance, SettlementResult } from '@/types/game';
import { groupSettlementsByRecipient } from '@/utils/settlementUtils';
import { GameCurrencyScope, useCurrency } from '@/contexts/CurrencyContext';
import Button from '@/components/Button';
import { Ionicons } from '@expo/vector-icons';
import { useReduceMotion } from '@/hooks/useReduceMotion';
import { computeRoundingDistortion } from '@/utils/roundingUtils';
import { resolveCashUnit } from '@/constants/CashUnits';
import { resolveTolerance } from '@/constants/Tolerances';
import { PreferredPayment } from '@/types/game';
import { resolvePayment } from '@/utils/paymentMethods';
import { buildShareMessage } from '@/utils/shareMessage';
import { track } from '@/services/usageEvents';
import { useTrackScreen } from '@/hooks/useTrackScreen';
import { reviewAfterShare, countCompletedGames } from '@/utils/reviewPrompt';
import { useNetwork } from '@/contexts/NetworkContext';
import {
  publishSharedGame,
  mintShareId,
  shareExpiryFrom,
  republishSharedGameInBackground,
} from '@/services/sharedGameService';
import { buildShareUrl } from '@/utils/shareLink';
import { shouldSendLink, shouldRepublishOnSettle, settlementsDiffer } from '@/utils/sharePublishGate';
import AppModal, { appModalStyles } from '@/components/AppModal';
import ModalButton from '@/components/ModalButton';
import { fallbackBannerCopy } from '@/utils/fallbackBannerCopy';
import { buildSummaryListData } from '@/utils/summaryListData';
import SummaryEmptyState from '@/components/summary/SummaryEmptyState';
import SummaryHudHeader from '@/components/summary/SummaryHudHeader';
import SummaryView from '@/components/summary/SummaryView';
import ActivityIconButton from '@/components/activity/ActivityIconButton';
import { hasActivity } from '@/utils/activityRows';
import { shouldHideRepeatedDate } from '@/utils/gameName';

/**
 * Ceiling on how long the share sheet may be delayed by the share-document
 * write. Beyond this we share text only — a share that never opens is worse
 * than a share without a link. Raced (not cancelled): the underlying
 * Firestore write is NOT aborted when this timeout wins, since setDoc has no
 * cancellation handle here. See handleShare for how that is made safe.
 */
const PUBLISH_TIMEOUT_MS = 3000;

// Fallback Banner Component
function isRetryableFallback(error?: string, balances?: PlayerBalance[], tolerance: number = 2.50): boolean {
  // 4xx = backend rejected (e.g. imbalance too large) — retry won't help
  if (error && /Server responded with status 4\d{2}/.test(error)) {
    return false;
  }

  // Detect imbalance locally — even if the server was unreachable,
  // retrying won't help when the data itself is the problem
  if (balances && balances.length > 0) {
    const totalBuyins = balances.reduce((sum, b) => sum + b.totalBuyins, 0);
    const totalCashouts = balances.reduce((sum, b) => sum + b.totalCashouts, 0);
    if (Math.abs(totalBuyins - totalCashouts) > tolerance) {
      return false;
    }
  }

  return true;
}

interface FallbackBannerProps {
  onDismiss: () => void;
  onRetry: () => void;
  isRetrying: boolean;
  errorMessage?: string;
  balances?: PlayerBalance[];
  tolerance: number;
  formatAmount: (n: number) => string;
}

function FallbackBanner({ onDismiss, onRetry, isRetrying, errorMessage, balances, tolerance, formatAmount }: FallbackBannerProps) {
  const retryable = isRetryableFallback(errorMessage, balances, tolerance);
  const timedOut = errorMessage === SOLVER_TIMEOUT_SENTINEL;

  const totalBuyins = (balances ?? []).reduce((sum, b) => sum + b.totalBuyins, 0);
  const totalCashouts = (balances ?? []).reduce((sum, b) => sum + b.totalCashouts, 0);
  const netDifference = Math.abs(totalBuyins - totalCashouts);

  // A timeout is not a connectivity problem, so it must not wear the signal icon.
  const icon = timedOut
    ? 'time-outline'
    : retryable
      ? 'cellular-outline'
      : 'alert-circle-outline';
  const text = fallbackBannerCopy(retryable, isRetrying, netDifference, tolerance, formatAmount, timedOut);

  return (
    <View style={styles.fallbackBanner} accessibilityRole="alert">
      <View style={styles.fallbackBannerContent}>
        <Ionicons name={icon as any} size={14} color="rgba(212,175,55,0.75)" />
        <Text style={styles.fallbackBannerText}>{text}</Text>
      </View>
      <View style={styles.fallbackBannerActions}>
        {retryable && (
          isRetrying ? (
            <ActivityIndicator size="small" color="#D4AF37" />
          ) : (
            <TouchableOpacity
              onPress={onRetry}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Retry for optimal settlements"
            >
              <Ionicons name="refresh-outline" size={16} color="#D4AF37" />
            </TouchableOpacity>
          )
        )}
        <TouchableOpacity
          onPress={onDismiss}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Dismiss notice"
        >
          <Ionicons name="close" size={16} color="rgba(255,255,255,0.4)" />
        </TouchableOpacity>
      </View>
    </View>
  );
}

interface GameSummaryContentProps {
  game: Game;
  /** Home reopens a completed game; the Account route shows it read-only (no Reopen). */
  allowReopen: boolean;
  /** Opens the game's activity log. The icon shows only when the game has one. */
  onOpenActivity?: () => void;
}

// The default export only installs the game's currency scope. It must not call
// useCurrency() itself: a hook in the component that renders the scope reads the
// ACCOUNT currency. The body below reads the game's.
export default function GameSummaryContent(props: GameSummaryContentProps) {
  return (
    <GameCurrencyScope game={props.game}>
      <GameSummaryContentBody {...props} />
    </GameCurrencyScope>
  );
}

function GameSummaryContentBody({ game, allowReopen, onOpenActivity }: GameSummaryContentProps) {
  const { updateGame, games } = useGame();
  const { user, accountCreatedAt } = useAuth();
  const nav = useGuardedRouter();
  const reduceMotion = useReduceMotion();
  const { formatAmount, formatAmountCompact, currency } = useCurrency();
  const { isOnline } = useNetwork();
  const { registerHelp } = useHelp();
  const [helpVisible, setHelpVisible] = useState(false);

  useTrackScreen('summary_viewed', { readOnly: !allowReopen });

  useFocusEffect(
    useCallback(() => {
      const unregister = registerHelp(() => setHelpVisible(true));
      return unregister;
    }, [registerHelp])
  );

  const handleSeeFullGuide = useCallback(() => {
    setHelpVisible(false);
    setTimeout(() => nav.push('/how-it-works' as any), 250);
  }, [nav]);

  const summary = useMemo(
    () => (game ? GameService.generateGameSummary(game) : null),
    [game]
  );
  const [settlementResult, setSettlementResult] = useState<SettlementResult | null>(() =>
    summary
      ? {
          settlements: summary.settlements,
          ...summary.settlementMeta,
        }
      : null
  );
  const [isLoadingSettlements, setIsLoadingSettlements] = useState(false);
  const [lastError, setLastError] = useState<string | undefined>();
  const [showFallbackBanner, setShowFallbackBanner] = useState(false);
  const [showReopenConfirm, setShowReopenConfirm] = useState(false);
  const balancesRef = useRef<PlayerBalance[]>(summary?.balances ?? []);
  const cashUnitRef = useRef<number | undefined>(summary?.game.cashUnit);

  useEffect(() => {
    balancesRef.current = summary?.balances ?? [];
    cashUnitRef.current = summary?.game.cashUnit;
  }, [summary]);

  // Done unwinds to Home from the Home flow, and back to Account from /played-game.
  const doneHint = allowReopen ? 'Returns to the home screen' : 'Returns to your account';

  useEffect(() => {
    if (!summary) {
      setSettlementResult(null);
      return;
    }

    // Banker mode: compute the star on-device. Never call the server, show the
    // fallback banner, or offer retry (those are keyed on server-vs-client fallback,
    // which does not apply to an intentional client computation).
    if (game?.settlementMode === 'banker' && game.bankerPlayerId) {
      const banker = game.players.find(p => p.id === game.bankerPlayerId);
      if (banker) {
        const result = calculateBankerSettlements(
          summary.balances,
          { id: banker.id, name: banker.name },
          resolveCashUnit(summary.game.cashUnit, currency),
        );
        setSettlementResult(result);
        setIsLoadingSettlements(false);
        setLastError(undefined);
        setShowFallbackBanner(false);
        GameService.cacheSettlements(game, result);
        updateGame(game); // fire-and-forget persist
        return;
      }
      // banker id unresolved (player removed) → fall through to optimal
    }

    // Check for cached settlements first
    const cachedResult = game
      ? GameService.getCachedSettlements(game)
      : null;

    // A 'client' fallback cached for a nothing-to-settle table is stale: builds before
    // 'none' existed threw on the server's empty list and cached the greedy fallback.
    // Drop it so getSettlements returns 'none' locally (and the normal path re-caches).
    if (
      cachedResult &&
      !(isFallbackSource(cachedResult.source) && isNothingToSettle(summary.balances))
    ) {
      setSettlementResult(cachedResult);
      setIsLoadingSettlements(false);

      // If server result, we're done
      if (!isFallbackSource(cachedResult.source)) {
        setLastError(undefined);
        setShowFallbackBanner(false);
        return;
      }

      // If greedy fallback, show cached but allow manual retry
      setLastError(cachedResult.error ?? 'Using cached on-device result');
      setShowFallbackBanner(true);
      return;
    }

    // No valid cache - fetch from server
    let cancelled = false;
    setSettlementResult({
      settlements: summary.settlements,
      ...summary.settlementMeta,
    });
    setIsLoadingSettlements(true);
    setLastError(undefined);

    (async () => {
      try {
        const result = await getSettlements(summary.balances, {
          settings: {
            cashRoundingUnit: resolveCashUnit(summary.game.cashUnit, currency),
            imbalanceTolerance: resolveTolerance(
              summary.game.imbalanceTolerance,
              currency,
            ),
          },
        });
        if (cancelled) return;

        setSettlementResult(result);

        // Cache the result
        if (game) {
          GameService.cacheSettlements(game, result);
          await updateGame(game);

          // bug-769: a solve on open (no valid cache, e.g. a fallback from completion) can
          // change what the host sees; a link already sent must follow. Compared with what
          // the summary showed before the solve, so an unchanged result writes nothing.
          if (
            user?.uid &&
            shouldRepublishOnSettle(game, { uid: user.uid, isOnline }) &&
            settlementsDiffer(summary.settlements, result.settlements)
          ) {
            republishSharedGameInBackground({
              uid: user.uid,
              game,
              balances: summary.balances,
              settlements: result.settlements,
              totalPot: summary.totalPot,
              currency,
            });
          }
        }

        if (isFallbackSource(result.source)) {
          setLastError(result.error ?? 'Using on-device fallback');
          setShowFallbackBanner(true);
        } else {
          setLastError(undefined);
          setShowFallbackBanner(false);
        }
      } catch (error) {
        if (cancelled) return;

        const message = error instanceof Error ? error.message : 'unknown-error';
        setLastError(message);
        setShowFallbackBanner(true);
        setSettlementResult(prev =>
          prev ?? {
            settlements: summary.settlements,
            ...summary.settlementMeta,
            error: message,
          }
        );
      } finally {
        if (!cancelled) {
          setIsLoadingSettlements(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [summary?.game.id, game?.settlementMode, game?.bankerPlayerId]);

  const handleRetry = async () => {
    if (!summary || !game) return;
    // What the host sees now, so a retry that lands the same settlements does not
    // rewrite the shared doc (and its "shared at") for nothing.
    const previousSettlements = settlementsToDisplay;

    setIsLoadingSettlements(true);
    setLastError(undefined);

    try {
      const result = await getSettlements(balancesRef.current, {
        // 15000, not a shorter "quick retry" value: a slow solve is exactly the
        // case this retry exists to recover, so a budget at or below the solver's
        // own 5000ms limit guarantees the retry fails.
        timeoutMs: 15000,
        settings: {
          cashRoundingUnit: resolveCashUnit(cashUnitRef.current, currency),
          imbalanceTolerance: resolveTolerance(
            summary.game.imbalanceTolerance,
            currency,
          ),
        },
      });
      setSettlementResult(result);

      // Cache the new result
      GameService.cacheSettlements(game, result);
      await updateGame(game);

      // bug-769: a link already sent must match the settlements the host now sees.
      if (
        user?.uid &&
        shouldRepublishOnSettle(game, { uid: user.uid, isOnline }) &&
        settlementsDiffer(previousSettlements, result.settlements)
      ) {
        republishSharedGameInBackground({
          uid: user.uid,
          game,
          balances: balancesRef.current,
          settlements: result.settlements,
          totalPot: summary.totalPot,
          currency,
        });
      }

      if (isFallbackSource(result.source)) {
        setLastError(result.error ?? 'Using on-device fallback');
        setShowFallbackBanner(true);
      } else {
        setShowFallbackBanner(false);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown-error';
      setLastError(message);
      setSettlementResult(prev =>
        prev ?? {
          settlements: summary.settlements,
          ...summary.settlementMeta,
          error: message,
        }
      );
    } finally {
      setIsLoadingSettlements(false);
    }
  };

  const handleReopen = async () => {
    if (!game) return;
    setShowReopenConfirm(false);
    GameService.reopenGame(game);
    await updateGame(game);
    track('game_reopened');
    nav.replace('/game/active' as any);
  };

  const handleRetryOnce = useSingleFlight(handleRetry);
  const handleReopenOnce = useSingleFlight(handleReopen, { navigates: true });

  const activeSettlementResult: SettlementResult | null =
    settlementResult ?? (summary ? {
      settlements: summary.settlements,
      ...summary.settlementMeta,
    } : null);
  const settlementsToDisplay = activeSettlementResult?.settlements ?? [];

  const groupedSettlements = useMemo(
    () => groupSettlementsByRecipient(settlementsToDisplay),
    [settlementsToDisplay]
  );

  const paymentByName = useMemo(() => {
    const map = new Map<string, PreferredPayment>();
    summary?.game.players.forEach(p => {
      const pref = resolvePayment(p);
      if (pref) map.set(p.name, pref);
    });
    return map;
    // Dep is the summary object, NOT summary.game.players — the players array is
    // mutated in place (active.tsx index-assigns into it), so its reference never
    // changes and a dep on it freezes this map for the lifetime of the mount.
  }, [summary]);

  // Banker mode is only really banker mode if the banker still resolves to a player.
  // The settlement recompute at :603 already requires both; these are the reads that
  // label the screen. Since 2026-08-07 removePlayer leaves 'banker' mode in place with
  // no bankerPlayerId, so a mode-only read would caption this screen "Banker" while
  // :603 fell through to the optimal solver — wrong rows under a confident label.
  // Plain const, not a hook: safe to sit above the `if (!game)` guard below.
  const hasResolvedBanker =
    !!game &&
    game.settlementMode === 'banker' &&
    game.players.some(p => p.id === game.bankerPlayerId);

  // Above the guard (Rules of Hooks). Banker-ness comes from the shared hasResolvedBanker
  // const above, so this read and the header's agree by construction. Dep is
  // `game`, NOT `game.players` — updateGame shallow-clones the Game, so the
  // players array reference never changes.
  const listData = useMemo(
    () =>
      buildSummaryListData({
        grouped: groupedSettlements,
        balances: summary?.balances ?? [],
        isBanker: hasResolvedBanker,
        bankerPlayerId: game?.bankerPlayerId,
      }),
    [groupedSettlements, summary, game],
  );

  // handleShare is defined below the `if (!summary)` guard, and a hook must sit above it (Rules of
  // Hooks), so this forwards through a closure. The arrow only runs on a tap, after the render that
  // defined handleShare has finished, so the later const is initialised by then.
  const handleShareOnce = useSingleFlight(() => handleShare());

  if (!summary) {
    return (
      <View style={styles.container}>
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <SummaryEmptyState label="No active game" icon="game-controller-outline" />
        </View>
      </View>
    );
  }

  const isBanker = hasResolvedBanker;
  const bankerName = isBanker
    ? game.players.find(p => p.id === game.bankerPlayerId)?.name
    : undefined;

  const handleShare = async () => {
    // Publish first, so the message can carry the link. Every failure mode here
    // degrades to the pre-existing text share rather than blocking or alerting.
    //
    // ⚠️ OFFLINE DOES NOT REJECT. setDoc resolves only when the BACKEND
    // acknowledges the write — offline it stays pending indefinitely rather
    // than throwing. That is true of any local cache, so it does not change
    // with firebaseService.ts's memoryLocalCache; what the memory cache adds is
    // that a pending write also dies with the process. A bare `await` here
    // would hang handleShare forever: no share sheet, no error, no catch. So the publish is BOTH skipped when
    // NetworkContext says we are offline AND raced against a timeout, because
    // isOnline can be stale and "connected to a captive portal" is still a hang.
    //
    // The shareId is minted via sharedGameService's mintShareId() — a local,
    // network-free Firestore auto-ID, not a write — rather than inside
    // publishSharedGame, and handed in through `game.shareId`, which
    // publishSharedGame already documents as reusing when present. That
    // decouples "know the id" from "the write acked": if the write times out
    // but is not cancelled and lands later, the link already in the message
    // still resolves once it does, and re-shares reuse (refresh) this doc
    // instead of orphaning it behind a freshly-minted second one. Firestore
    // itself stays behind sharedGameService — this screen never imports
    // firebase/firestore directly.
    let shareId: string | undefined;
    let linkIsSafeToSend = false;

    if (user?.uid && isOnline) {
      const mintedId = game.shareId ?? mintShareId();
      const gameForPublish = game.shareId
        ? game
        : { ...game, shareId: mintedId };

      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const publishPromise = publishSharedGame({
        uid: user.uid,
        game: gameForPublish,
        balances: summary.balances,
        settlements: settlementsToDisplay,
        totalPot: summary.totalPot,
        currency,
      });
      // If the timeout below wins the race, this promise is still running.
      // Swallow whatever it eventually does — nothing else is awaiting it by
      // then, so an unswallowed rejection would surface as an unhandled
      // promise rejection.
      publishPromise.catch(() => {});

      try {
        const raceResult = await Promise.race([
          publishPromise.then(() => 'acked' as const),
          new Promise<'timeout'>(resolve => {
            timeoutHandle = setTimeout(() => resolve('timeout'), PUBLISH_TIMEOUT_MS);
          }),
        ]);

        shareId = mintedId;
        // Gate on "an ack was OBSERVED", never on "an id exists". The block
        // below persists shareId even on a timeout — deliberately, so a
        // late-landing write is not orphaned — so a re-share's shareId proves
        // only that an id was MINTED. Reading it as proof the document exists
        // sent a link to a document that may never have been written, and the
        // recipient read "This shared game has expired" for a game the host
        // believed they had published. shareAcked is the fact that actually
        // licenses the link.
        linkIsSafeToSend = shouldSendLink({
          acked: raceResult === 'acked',
          previouslyAcked: game.shareAcked,
        });

        // Persist the id regardless of ack vs timeout, so a re-share reuses
        // (refreshes) THIS document instead of orphaning it behind a second
        // mint. Safe unconditionally: on ack it is definitely correct; on
        // timeout the write may still land under this exact id, and pointing
        // game.shareId at it now is what prevents the orphan.
        //
        // nextAcked is computed separately from linkIsSafeToSend, even though
        // the two agree today: this stores a FACT ("a write for this game
        // acked at some point"), while the gate above is a POLICY. Coupling
        // them would let a future change to the policy silently rewrite the
        // stored fact. `!!` on both sides is load-bearing — a bare
        // `raceResult === 'acked' || game.shareAcked` evaluates to
        // undefined on a first share that times out, which writes an undefined
        // field and compares unequal to itself on the next pass. A timed-out
        // first share must store an explicit false.
        //
        // saveGameToFirestore uses { merge: true }, so this path is the only
        // writer of the field. It is NOT remotely monotonic: a second device
        // holding a stale false can overwrite a true. That fails SAFE — the
        // stale device withholds a link rather than sending a dead one.
        const nextAcked = raceResult === 'acked' || !!game.shareAcked;
        if (game.shareId !== shareId || nextAcked !== !!game.shareAcked) {
          await updateGame({ ...game, shareId, shareAcked: nextAcked });
        }
      } catch (error) {
        // A genuine rejection (permission-denied, quota, ...) arriving BEFORE
        // the timeout — the write will not land, so there is no id to send
        // or persist.
        console.warn('Could not publish shared game; sharing text only:', error);
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }
    }

    // The expiry is recomputed here rather than read back off the write,
    // which is deliberate. On a refresh of a game that was already acked
    // (previouslyAcked === true) the URL is built whether or not THIS write
    // acked (see linkIsSafeToSend above) — a failed refresh then leaves the
    // document on its OLD expiresAt while this stamps a fresh one -- the link
    // then claims to live longer than it does, and the doormat falls through to
    // its normal "get the app" path. That is the harmless direction: claiming
    // an expired link is still good costs one install; claiming a good link is
    // expired turns a working share into a dead end. A refresh of a legacy
    // game that has shareId but no shareAcked is NOT covered by that
    // reasoning: if its write times out, linkIsSafeToSend is false and no URL
    // is built at all.
    const shareUrl =
      linkIsSafeToSend && shareId
        ? buildShareUrl(shareId, shareExpiryFrom(new Date()))
        : undefined;

    try {
      const message = buildShareMessage({
        gameName: game.name,
        totalPot: summary.totalPot,
        grouped: groupedSettlements,
        paymentByName,
        formatAmount,
        mode: isBanker ? 'banker' : 'optimal',
        bankerName,
        shareUrl,
      });
      const result = await Share.share({ message });
      if (result.action !== Share.dismissedAction) {
        track('share_link_created', { published: !!shareUrl });
      }
      reviewAfterShare(result.action, {
        completedGames: countCompletedGames(games),
        accountCreatedAt,
        fallbackShown: showFallbackBanner,
      });
    } catch (error) {
      console.error('Error sharing:', error);
    }
  };

  const distortion = computeRoundingDistortion(summary.balances, resolveCashUnit(summary.game.cashUnit, currency));

  // An ELEMENT, not an inline arrow component — `ListHeaderComponent={() => …}` is a new
  // component type every render and remounts the whole header.
  const listHeader = (
    <>
      {/* Game Header */}
      <View style={styles.header}>
        <View style={styles.headerTitleRow}>
          <View style={styles.titleColumn}>
            <Text style={styles.gameTitle}>{game.name}</Text>
            {!shouldHideRepeatedDate(game.name, game.date) && (
              <Text style={styles.gameDate}>
                {new Date(game.date).toLocaleDateString('en-US')}
              </Text>
            )}
          </View>
          <View style={styles.headerIcons}>
            {onOpenActivity && hasActivity(game.activity) && (
              <ActivityIconButton onPress={onOpenActivity} />
            )}
            <TouchableOpacity
              style={styles.shareIconButton}
              onPress={handleShareOnce}
              activeOpacity={0.6}
              accessibilityLabel="Share game summary"
              accessibilityHint="Opens share dialog to send summary via apps"
              accessibilityRole="button"
            >
              <Ionicons name="share-outline" size={20} color="#B072BB" />
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Total Pot Hero Metric */}
      <View style={styles.heroPotSection}>
        <SummaryHudHeader label="TOTAL POT" />
        <View style={styles.heroPotDisplay}>
          <Text style={styles.heroPotAmount}>
            {formatAmount(summary.totalPot)}
          </Text>
        </View>
      </View>

      <SummaryHudHeader label={isBanker ? 'PAYOUTS' : 'SETTLEMENTS'} />

      {/* Fallback notice */}
      {showFallbackBanner && (
        <FallbackBanner
          onDismiss={() => setShowFallbackBanner(false)}
          onRetry={handleRetryOnce}
          isRetrying={isLoadingSettlements}
          errorMessage={lastError}
          balances={summary.balances}
          formatAmount={formatAmount}
          tolerance={resolveTolerance(
            summary.game.imbalanceTolerance,
            currency,
          )}
        />
      )}

      {/* Rounding distortion note — net-based, so it does not describe banker
          cash-out payouts; suppressed in banker mode. */}
      {!isBanker && distortion.maxDelta > 0 && (
        <Text style={styles.roundingNote}>
          Rounded to {formatAmount(resolveCashUnit(summary.game.cashUnit, currency))}. The largest change is {formatAmount(distortion.maxDelta)}.
        </Text>
      )}
    </>
  );

  return (
    <View style={styles.container}>
      <SummaryView
        data={listData}
        formatAmount={formatAmount}
        formatAmountCompact={formatAmountCompact}
        paymentByName={paymentByName}
        reduceMotion={reduceMotion}
        ListHeaderComponent={listHeader}
      />

      {/* Actions */}
      <View style={styles.actions}>
        {game.status === 'completed' && allowReopen ? (
          <View style={styles.actionRow}>
            <View style={styles.actionRowItem}>
              <Button
                onPress={() => setShowReopenConfirm(true)}
                title="Reopen"
                variant="secondary"
                accessibilityHint="Reopen this game to edit buy-ins and cash-outs"
              />
            </View>
            <View style={styles.actionRowItem}>
              <Button
                onPress={() => nav.dismissAll()}
                title="Done"
                variant="primary"
                accessibilityHint={doneHint}
              />
            </View>
          </View>
        ) : (
          <Button
            onPress={() => nav.dismissAll()}
            title="Done"
            variant="primary"
            fullWidth
            accessibilityHint={doneHint}
          />
        )}
      </View>

      {allowReopen && (
      <AppModal
        visible={showReopenConfirm}
        onClose={() => setShowReopenConfirm(false)}
        dismissOnBackdrop={false}
        contentStyle={appModalStyles.centeredContent}
      >
        <Ionicons name="refresh-circle-outline" size={48} color="#B072BB" style={styles.reopenIcon} />
        <Text style={appModalStyles.title}>Reopen this game?</Text>
        <Text style={styles.reopenModalText}>
          You'll be able to edit buy-ins and cash-outs, then complete it again.
        </Text>
        <View style={styles.reopenModalButtons}>
          <ModalButton variant="cancel" title="Cancel" onPress={() => setShowReopenConfirm(false)} />
          <ModalButton variant="confirm" title="Reopen" onPress={handleReopenOnce} />
        </View>
      </AppModal>
      )}

      <HelpSheet
        visible={helpVisible}
        title="Reading Results"
        topics={getTopicsByIds(getSummaryTopicIds(game.settlementMode))}
        onClose={() => setHelpVisible(false)}
        onSeeFullGuide={handleSeeFullGuide}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
  // SPACING RULE, shared with app/g/[shareId].tsx (stated in full in that file's
  // closing docstring): 14 below every HUD header rule (summaryStyles.hudHeader's
  // marginBottom), 32 of RENDERED space between sections. It governs those two gaps
  // only — NOT spacing within a section, which is why fallbackBanner keeps its own
  // marginBottom: 10 between the SETTLEMENTS header and the first card on the
  // fallback path. These four keys — header, heroPotSection, heroPotDisplay,
  // heroPotAmount — plus gameDate are VALUE-MATCHED to that screen. Change together.
  header: {
    marginBottom: 32,
    backgroundColor: 'transparent',
  },
  headerTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    backgroundColor: 'transparent',
  },
  titleColumn: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  headerIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  shareIconButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 0,
  },
  gameTitle: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#B072BB',
    letterSpacing: 1,
  },
  // Explicit colour, NOT `opacity: 0.5` on white: opacity on a Text is applied
  // inconsistently across platforms, and the value it approximated (~#808080) is
  // 5.3:1 on #0A0A0A where #A0A0A0 is 8.9:1. Matches [shareId].tsx's gameMeta.
  gameDate: {
    fontSize: 14,
    color: '#A0A0A0',
  },
  heroPotSection: {
    marginBottom: 32,
  },
  // No paddingVertical. SummaryHudHeader's own marginBottom: 14 is the gap above
  // every other header's content; the 20 that used to sit on top of it made the pot
  // 34 above / 52 below where every other section is 14 / 32.
  heroPotDisplay: {
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  heroPotAmount: {
    fontSize: 52,
    // Load-bearing. With no lineHeight a 52pt Text gets ~1.2x natural leading, so the
    // box carries ~10pt of empty space no style value shows and the rule-to-digit
    // distance reads far wider than the identical 14 elsewhere. 56 rather than 52:
    // dropping lineHeight below fontSize clips glyphs on Android.
    lineHeight: 56,
    fontWeight: 'bold',
    color: '#B072BB',
  },
  actions: {
    paddingVertical: 20,
    gap: 12,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 20,
  },
  actionRowItem: {
    flex: 1,
  },
  // Fallback Banner styles (slim inline notice) — gold, not the purple brand
  // accent, so the notice reads as a warning instead of blending into the UI.
  fallbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(212,175,55,0.08)',   // Colors.dark.warning @ 8%
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(212,175,55,0.22)',       // Colors.dark.warning @ 22%
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
    gap: 10,
  },
  fallbackBannerContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'transparent',
  },
  fallbackBannerText: {
    flex: 1,
    fontSize: 12,
    color: 'rgba(212,175,55,0.90)',             // Colors.dark.warning @ 90%
    lineHeight: 16,
  },
  fallbackBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'transparent',
  },
  reopenIcon: {
    alignSelf: 'center',
    marginBottom: 8,
  },
  reopenModalText: {
    fontSize: 15,
    color: 'rgba(255,255,255,0.75)',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 20,
  },
  reopenModalButtons: {
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  roundingNote: {
    fontSize: 12,
    color: 'rgba(176,114,187,0.55)',
    textAlign: 'center',
    marginBottom: 10,
    letterSpacing: 0.3,
  },
});
