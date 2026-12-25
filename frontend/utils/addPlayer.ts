import type { Player, Transaction } from '@/types/game';
import type { SavedPlayer } from '@/services/savedPlayersService';

/** Trim + lowercase for case-insensitive name comparison. */
const norm = (name: string): string => name.trim().toLowerCase();

/**
 * True if any player already in the game (active OR completed) has this name,
 * compared trimmed + case-insensitively. Enforces game-wide unique names.
 */
export function isNameTakenInGame(players: Player[], name: string): boolean {
  const target = norm(name);
  if (!target) return false;
  return players.some(p => norm(p.name) === target);
}

/**
 * The in-game player whose name matches `name` (trimmed, case-insensitive), or null.
 * Searches active AND completed players, exactly like isNameTakenInGame.
 *
 * The find-one counterpart to isNameTakenInGame (same `norm`). Saved picker rows do not
 * call it directly: their "Added ✓" state and Undo target come from isSavedInGame /
 * findPlayerForSaved below, which fall back to this for the name match.
 */
export function findPlayerByName(players: Player[], name: string): Player | null {
  const target = norm(name);
  if (!target) return null;
  return players.find(p => norm(p.name) === target) ?? null;
}

/**
 * The in-game player a saved entry stands for: the slot linked to it (`savedPlayerId`),
 * else an unlinked-or-linked player of the same name (findPlayerByName). A slot renamed
 * with "Just this game" keeps its link, so it still counts (bug-791 follow-up).
 *
 * The picker's "Added ✓" state (isSavedInGame) and its Undo target (this) MUST agree:
 * a divergence renders an Undo that does nothing, or one that adds a second player.
 */
export function findPlayerForSaved(players: Player[], saved: { id: string; name: string }): Player | null {
  return players.find(p => p.savedPlayerId === saved.id) ?? findPlayerByName(players, saved.name);
}

/**
 * The in-game player linked to this saved entry, by savedPlayerId only (no name fallback).
 * Finds a slot renamed with "Just this game", so the typed-name hint and the Add check
 * can both say the saved player is already in the game under another name.
 */
export function findLinkedSlot(players: Player[], savedId: string): Player | null {
  return players.find(p => p.savedPlayerId === savedId) ?? null;
}

/** True when the saved entry is already in the game; the predicate form of findPlayerForSaved. */
export function isSavedInGame(players: Player[], saved: { id: string; name: string }): boolean {
  return findPlayerForSaved(players, saved) !== null;
}

/**
 * Saved players whose name exactly equals `name` (trimmed, case-insensitive).
 * Saved names are unique, so this is normally 0 or 1; 2+ only for legacy data.
 */
export function matchSavedByExactName(saved: SavedPlayer[], name: string): SavedPlayer[] {
  const target = norm(name);
  if (!target) return [];
  return saved.filter(p => norm(p.name) === target);
}

/**
 * Saved players whose name contains `query` (trimmed, case-insensitive substring).
 * An empty query returns the same list reference (preserves input order).
 */
export function filterSavedByQuery(saved: SavedPlayer[], query: string): SavedPlayer[] {
  const q = norm(query);
  if (!q) return saved;
  return saved.filter(p => norm(p.name).includes(q));
}

/**
 * Slim in-modal confirmation label shown after adds. Returns null until at
 * least one player has been added (and a name is known), so the line only
 * appears once there is something to confirm. Excludes the ✓ glyph — the
 * caller renders that as styled prefix.
 */
export function formatAddedConfirmation(
  lastAddedName: string | null,
  count: number,
  amountLabel?: string | null,
): string | null {
  if (count < 1 || !lastAddedName) return null;
  const amount = amountLabel ? ` · ${amountLabel}` : '';
  return `Added ${lastAddedName}${amount} · ${count} total`;
}

/**
 * The single saved player whose name exactly matches `name`, or null when there
 * is no match or 2+ legacy-duplicate matches (ambiguous — the caller must not
 * auto-bind). Backs the "Using saved …" surface in the Add Players modal.
 */
export function singleExactSavedMatch(saved: SavedPlayer[], name: string): SavedPlayer | null {
  const matches = matchSavedByExactName(saved, name);
  return matches.length === 1 ? matches[0] : null;
}

/**
 * True when the just-added player is already shown as an in-game "Added ✓" row
 * among the visible saved rows, making the confirmation banner redundant. Used
 * to smart-suppress the banner: show it only when the add is NOT otherwise
 * visible (e.g. a typed-new, non-saved name, or one past the visible limit).
 */
export function isLastAddVisibleInList(
  lastAddedName: string | null,
  visibleSaved: SavedPlayer[],
  players: Player[],
): boolean {
  const target = norm(lastAddedName ?? '');
  if (!target) return false;
  return visibleSaved.some(p => norm(p.name) === target && isNameTakenInGame(players, p.name));
}

/**
 * True when the post-add confirmation banner should render. The banner is
 * normally suppressed once the just-added player's row is already visible in
 * the list (isLastAddVisibleInList) — the in-list "Added ✓" row already
 * conveys the add. But that row carries no amount, so when the add carried a
 * default buy-in (lastAddedAmount !== null), the banner is the only place the
 * amount is shown — always show it in that case. Also requires a label to
 * exist at all (mirrors formatAddedConfirmation's own null cases).
 */
export function shouldShowAddedConfirmation(
  addedConfirmLabel: string | null,
  lastAddedAmount: number | null,
  lastAddedName: string | null,
  visibleSaved: SavedPlayer[],
  players: Player[],
): boolean {
  if (!addedConfirmLabel) return false;
  return lastAddedAmount !== null || !isLastAddVisibleInList(lastAddedName, visibleSaved, players);
}

/**
 * Saved players ordered by name, case-insensitive. Returns a NEW array; the input is not
 * mutated. This is the display order for the Add Players modal — deliberately not the
 * `updatedAt` desc order that savedPlayersService returns, because that key is bumped on
 * every add and would reorder the list under the user mid-session.
 */
export function sortSavedByName(saved: SavedPlayer[]): SavedPlayer[] {
  return [...saved].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

/**
 * True when removing this player from the game is perfectly reversible by re-tapping their
 * saved row — they hold no state a re-add would not reproduce. Gates SILENT undo in the Add
 * Players modal; everything else must route to a confirmation, because
 * GameService.removePlayer cascade-deletes the player's transactions.
 *
 * The three clauses each pin something a re-add cannot restore:
 *  - completedAt: a cashed-out player has been reconciled; that is bookkeeping, not a mis-tap.
 *  - bankerPlayerId: removePlayer clears the banker (the mode stays 'banker', so the game is
 *    left un-completable until one is re-picked); re-adding does not re-designate them.
 *  - transactions: only "none" or "exactly the default buy-in" are reproducible. A hand-typed
 *    amount, a rebuy, or a cashout is real data.
 */
export function isLosslessUndo(
  player: Player,
  transactions: Transaction[],
  gameDefaultBuyIn: number,
  bankerPlayerId: string | undefined,
): boolean {
  if (player.completedAt) return false;
  if (bankerPlayerId === player.id) return false;

  const own = transactions.filter(t => t.playerId === player.id);
  if (own.length === 0) return true;
  if (own.length > 1) return false;

  const only = own[0];
  return only.type === 'buyin' && gameDefaultBuyIn > 0 && only.amount === gameDefaultBuyIn;
}

/**
 * Where the post-add ✓ confirmation renders.
 *
 * Deliberately separate from shouldShowAddedConfirmation: that one decides WHETHER there is
 * a message, this one decides WHERE it goes. Keeping them apart is what stopped the two
 * concerns from drifting into one condition that no longer states its own reason.
 *
 * `hasSubject` closes it entirely. While a name is being entered, the Add Players card shows
 * no status messages between the name box and the buy-in box — only the name control, the
 * (filtered) saved list, the buy-in box, the save-player slot, and the Add button; a status
 * message there lands between the name box and the buy-in box, which is the reported defect.
 * That in-flow render also had no fade timer (only the floating pill's opacity is animated),
 * so it persisted, and it could resurrect: with a 0 default buy-in the whether-gate falls
 * through to !isLastAddVisibleInList, and during a commit the visible list is filtered to the
 * NEW subject and never contains the previously-added player, so the gate re-opened.
 *
 * `savedCount < 2` is the exact reduction of the old
 * `!showSavedPicker || filteredSaved.length < 2` once the message is browse-only: in browse
 * the query is empty, filterSavedByQuery returns the list unchanged, so filteredSaved IS the
 * saved roster. Below two rows the bottom-anchored pill has nothing to float over (0 rows) or
 * would cover the only row and hide its Undo control (1 row) — it is pointerEvents="none", so
 * the row stays tappable, but hidden is hidden.
 */
export type AddedConfirmationPlacement = 'none' | 'pill' | 'inline';

export function addedConfirmationPlacement(
  shouldShow: boolean,
  hasSubject: boolean,
  savedCount: number,
): AddedConfirmationPlacement {
  if (!shouldShow || hasSubject) return 'none';
  return savedCount < 2 ? 'inline' : 'pill';
}

/**
 * Where focus goes once an add completes, and where it goes when a tapped pick is abandoned
 * via the '‹ Adding' header.
 *
 * A typed add keeps the caret in the search box so the next name can be typed straight away.
 * A tap that began from a SEARCH does the same: the host filtered the list to find someone
 * and is most likely about to search again, so dropping the keyboard costs them a tap. A tap
 * made while BROWSING keeps the keyboard down — that is the state the tall (80%-of-window)
 * browse card exists for, and the keyboard was already down, so there is nothing to preserve.
 *
 * 'dismiss' is not a no-op even though the buy-in field unmounts on its own: on the
 * 0-default-buy-in path that field holds focus, and dismissing explicitly makes the outcome
 * independent of unmount timing.
 */
export function postAddFocusTarget(
  tapOrigin: boolean,
  cameFromSearch: boolean,
): 'search' | 'dismiss' {
  return !tapOrigin || cameFromSearch ? 'search' : 'dismiss';
}

/**
 * Whether an add should offer to link past games: only when THIS add created the saved
 * player. Binding an existing saved player, or a forced-unlinked add, never offers.
 */
export function shouldOfferLinkAfterAdd(args: {
  createdSavedId: string | undefined;
  bound: boolean;
  forceUnlinked: boolean;
}): boolean {
  return !!args.createdSavedId && !args.bound && !args.forceUnlinked;
}
