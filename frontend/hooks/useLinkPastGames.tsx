import React, { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import LinkPastGamesSheet from '@/components/LinkPastGamesSheet';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useGame } from '@/contexts/GameContext';
import {
  getSavedPlayerById,
  getSavedPlayers,
  hasMergedRemote,
  updateSavedPlayer,
  type SavedPlayer,
} from '@/services/savedPlayersService';
import {
  linkedMessage,
  offerMessage,
  paymentConfirmMessage,
  performLink,
  performUndo,
  undoPaymentNotRestoredMessage,
  type LinkFlowDeps,
  type LinkOutcome,
} from '@/utils/linkFlow';
import {
  linkGroups,
  livingIdsOrNull,
  matchingGroup,
  orderForTarget,
  type EntryRef,
  type LinkGroup,
} from '@/utils/linkPastGames';
import { visibleHistoryIds } from '@/utils/tierLimits';

interface PickerState {
  saved: SavedPlayer;
  groups: LinkGroup[];
  open: boolean;
}

interface Prepared {
  groups: LinkGroup[];
}

export interface UseLinkPastGamesOptions {
  /** Called after a link wrote games and after an undo, so a screen can re-read saved players. */
  onSavedChanged?: () => void;
}

export interface UseLinkPastGames {
  openPicker: (saved: SavedPlayer) => void;
  offerAfterSave: (saved: SavedPlayer, opts: { allowChoose: boolean }) => void;
  sheet: React.ReactElement;
}

const ERROR_TITLE = 'Error';
const LINK_ERROR = 'Could not link games. Please try again.';

/** The payment-carry prompt, as a promise. Dismissing it counts as "Keep current". */
function askPaymentConfirm(name: string): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    Alert.alert(
      'Update saved payment?',
      paymentConfirmMessage(name),
      [
        { text: 'Keep current', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Use last payment', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * Entry points for linking past games to a saved player: the picker sheet and
 * the offer shown right after a new saved player is created.
 */
export function useLinkPastGames(
  uid: string | null,
  options: UseLinkPastGamesOptions = {},
): UseLinkPastGames {
  const { games, loading, remoteSettled, linkPastEntries, undoLinkPastEntries } = useGame();
  const { isPro } = useAuth();
  // Inside a GameCurrencyScope this is the GAME's currency, not the account's. The sheet below gets it as
  // accountCurrency, so do not render it inside a game scope without passing the account currency explicitly.
  const { currency } = useCurrency();

  // The offer is called from async flows (after an add finishes), so read the latest
  // values through a ref rather than the render that created the callback.
  const latest = useRef({
    games, loading, remoteSettled, isPro, linkPastEntries, undoLinkPastEntries,
  });
  latest.current = { games, loading, remoteSettled, isPro, linkPastEntries, undoLinkPastEntries };
  const onSavedChangedRef = useRef(options.onSavedChanged);
  onSavedChangedRef.current = options.onSavedChanged;

  const [picker, setPicker] = useState<PickerState | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const prepare = useCallback(
    async (saved: SavedPlayer): Promise<Prepared | null> => {
      if (!uid) return null;
      const living = livingIdsOrNull(await getSavedPlayers(uid), hasMergedRemote(uid));
      const { games: current, isPro: pro } = latest.current;
      const visible = pro ? null : visibleHistoryIds(current, false);
      const groups = orderForTarget(linkGroups(current, living, visible), saved.name);
      return { groups };
    },
    [uid],
  );

  const makeDeps = useCallback(
    (livingIds: ReadonlySet<string> | null): LinkFlowDeps => ({
      link: (id, refs) => latest.current.linkPastEntries(id, refs, livingIds),
      undo: receipt => latest.current.undoLinkPastEntries(receipt),
      games: () => latest.current.games,
      // getSaved may throw: performLink/performUndo catch it and skip the payment step, which a
      // swallowed error here would hide (performLink would fall back to the stale snapshot).
      getSaved: id => (uid ? getSavedPlayerById(uid, id) : Promise.resolve(undefined)),
      // The games are already linked by the time these run, so a failure here must not
      // turn a successful link into an error alert with no Undo.
      updateSaved: async (id, patch) => {
        if (!uid) return;
        try {
          await updateSavedPlayer(uid, id, patch);
        } catch (e) {
          console.warn('Link past games: could not update saved payment', e);
        }
      },
      confirmPayment: async name => {
        try {
          return await askPaymentConfirm(name);
        } catch (e) {
          console.warn('Link past games: payment confirm failed', e);
          return false;
        }
      },
    }),
    [uid],
  );

  const showLinked = useCallback(
    (saved: SavedPlayer, outcome: LinkOutcome, deps: LinkFlowDeps) => {
      Alert.alert('Games linked', linkedMessage(saved.name, outcome.linkedGames), [
        {
          text: 'Undo',
          onPress: () => {
            performUndo(deps, outcome)
              .then(res => {
                onSavedChangedRef.current?.();
                if (res.paymentRestoreFailed) {
                  Alert.alert('Link undone', undoPaymentNotRestoredMessage(saved.name));
                }
              })
              .catch(() =>
                Alert.alert(ERROR_TITLE, 'Could not undo the link. Please try again.'),
              );
          },
        },
        { text: 'OK' },
      ]);
    },
    [],
  );

  /** Returns true when the link call itself succeeded. */
  const runLink = useCallback(
    async (saved: SavedPlayer, refs: EntryRef[]): Promise<boolean> => {
      let outcome: LinkOutcome;
      let deps: LinkFlowDeps;
      try {
        // Re-read the saved list at write time, not when the picker or offer opened.
        const living = uid
          ? livingIdsOrNull(await getSavedPlayers(uid), hasMergedRemote(uid))
          : null;
        deps = makeDeps(living);
        outcome = await performLink(deps, saved, refs);
      } catch {
        Alert.alert(ERROR_TITLE, LINK_ERROR);
        return false;
      }
      if (outcome.linkedGames > 0) {
        showLinked(saved, outcome, deps);
        onSavedChangedRef.current?.();
      }
      return true;
    },
    [uid, makeDeps, showLinked],
  );

  const ready = () => !latest.current.loading && latest.current.remoteSettled;

  const openPicker = useCallback(
    (saved: SavedPlayer) => {
      if (!ready()) {
        Alert.alert('Games still loading', 'Try again in a moment.');
        return;
      }
      prepare(saved)
        .then(p => {
          if (p) setPicker({ saved, groups: p.groups, open: true });
        })
        .catch(() => Alert.alert(ERROR_TITLE, LINK_ERROR));
    },
    [prepare],
  );

  const offerAfterSave = useCallback(
    (saved: SavedPlayer, opts: { allowChoose: boolean }) => {
      if (!ready()) return;
      prepare(saved)
        .then(p => {
          if (!p) return;
          const match = matchingGroup(p.groups, saved.name);
          if (!match || match.entries.length === 0) return;
          const refs = match.entries.map(e => e.ref);
          Alert.alert(
            'Link past games?',
            offerMessage(saved.name, match.gameCount),
            [
              { text: 'Not now', style: 'cancel' },
              ...(opts.allowChoose
                ? [{ text: 'Choose…', onPress: () => openPicker(saved) }]
                : []),
              { text: 'Link', onPress: () => { void runLink(saved, refs); } },
            ],
          );
        })
        .catch(() => {
          // An offer is a nicety; failing to build one is never worth an alert.
        });
    },
    [prepare, openPicker, runLink],
  );

  const close = useCallback(() => setPicker(p => (p ? { ...p, open: false } : p)), []);

  const onConfirm = useCallback(
    async (refs: EntryRef[]) => {
      if (!picker || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        const ok = await runLink(picker.saved, refs);
        if (ok) close();
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [picker, runLink, close],
  );

  const sheet = (
    <LinkPastGamesSheet
      visible={!!picker?.open}
      onClose={close}
      targetName={picker?.saved.name ?? ''}
      groups={picker?.groups ?? []}
      accountCurrency={currency}
      busy={busy}
      onConfirm={onConfirm}
    />
  );

  return { openPicker, offerAfterSave, sheet };
}
