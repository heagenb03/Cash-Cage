/**
 * The frozen projection a host writes to /sharedGames/{shareId}.
 *
 * This is NOT a copy of the Game doc. It is the minimum the summary screen
 * actually draws: no transactions, no player roster, no savedPlayerId. The
 * host's buy-in/cash-out history and saved-player linkage never leave the device.
 *
 * playerId DOES travel, on both the balances and the banker. That is forced, not
 * stylistic: buildSummaryListData reads balance.playerId for the non-playing-banker
 * hint and again for the React key. Player IDs are local UUIDs — meaningless off
 * the host's device, and they leak nothing.
 *
 * No react-native import — this stays unit-testable under jest-expo/node.
 */
import { ActivityEntry, Game, PlayerBalance, PreferredPayment, Settlement } from '@/types/game';
import {
  CurrencyCode,
  DEFAULT_CURRENCY,
  SUPPORTED_CURRENCIES,
} from '@/constants/Currencies';
import { GameService } from '@/services/gameService';
import { resolvePayment } from '@/utils/paymentMethods';

/**
 * Bumped only for a snapshot shape that older INSTALLED builds cannot render.
 * Installed builds are not upgradable on demand, so a future incompatible shape
 * must be gated on this and show "Update Cash Cage to view this game".
 */
export const SHARED_GAME_SCHEMA = 1;

export interface SharedGameSnapshot {
  gameName: string;
  date: Date;
  currency: CurrencyCode;
  /** ALREADY RESOLVED — see buildSharedGameSnapshot. Never the raw game field. */
  settlementMode: 'optimal' | 'banker';
  /** Present only in resolved banker mode. Renders the header subhead. */
  bankerName?: string;
  /** Present only in resolved banker mode. Feeds the non-playing-banker hint. */
  bankerPlayerId?: string;
  totalPot: number;
  balances: PlayerBalance[];
  settlements: Settlement[];
  /**
   * Keyed by player NAME, matching the paymentByName map summary.tsx already
   * builds and the name-based Settlement type. A plain object, not a Map:
   * Firestore cannot store a Map. paymentMapFromSnapshot is the adapter.
   */
  payments: Record<string, PreferredPayment>;
  /**
   * The game's activity log in append order. Present only when the game's list is
   * non-empty. playerName is the player's CURRENT name while they are still in the
   * game; a removed player keeps the name stored on the entry.
   */
  activity?: ActivityEntry[];
}

function resolveCurrency(code: string | undefined): CurrencyCode {
  // game.currency is typed `string`, so a stale doc can hold anything. An
  // unsupported code would make createCurrencyFormatters read
  // SUPPORTED_CURRENCIES[code] as undefined and throw on meta.locale.
  if (code && code in SUPPORTED_CURRENCIES) return code as CurrencyCode;
  return DEFAULT_CURRENCY;
}

export function buildSharedGameSnapshot(params: {
  game: Game;
  balances: PlayerBalance[];
  settlements: Settlement[];
  totalPot: number;
  /** The game's display currency when the game itself is unstamped. Never written onto `game`. */
  currency?: string;
}): SharedGameSnapshot {
  const { game, balances, settlements, totalPot } = params;

  // THE RESOLVED MODE, not game.settlementMode. Since 2026-08-07 removePlayer
  // leaves 'banker' mode in place with no bankerPlayerId, and bankerPlayerId also
  // persists in optimal mode as the remembered choice. The snapshot omits
  // players[], so the viewer cannot re-derive this — it must be decided here.
  // The DECISION comes from the shared GameService.hasRememberedBanker, the same
  // roster-resolution rule active.tsx already calls at two other sites — do not
  // hand-roll a third copy of it. The lookup below only resolves the display
  // name/id once the decision says a valid banker exists.
  const bankerPlayer =
    game.settlementMode === 'banker' && GameService.hasRememberedBanker(game)
      ? game.players.find(p => p.id === game.bankerPlayerId)
      : undefined;

  const payments: Record<string, PreferredPayment> = {};
  for (const player of game.players) {
    // Default only leaves the device (spec §"Why default-only"). The published wire format
    // is unchanged, so firestore.rules needs no edit and already-published docs keep parsing.
    const pref = resolvePayment(player);
    if (!pref) continue;
    // Build the entry field-by-field so an undefined handle is ABSENT rather
    // than present-and-undefined — Firestore rejects undefined values.
    payments[player.name] =
      pref.handle === undefined
        ? { method: pref.method }
        : { method: pref.method, handle: pref.handle };
  }

  // Copy each entry (and its Date) so the snapshot stays frozen, take the current
  // name from the roster by playerId, and drop undefined fields: Firestore rejects them.
  const activity = (game.activity ?? []).map(entry => {
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(entry)) {
      if (value !== undefined) copy[key] = value;
    }
    const current = entry.playerId
      ? game.players.find(p => p.id === entry.playerId)
      : undefined;
    return {
      ...copy,
      at: new Date(entry.at.getTime()),
      ...(current ? { playerName: current.name } : {}),
    } as unknown as ActivityEntry;
  });

  return {
    gameName: game.name,
    // Copy, not alias: game.date is a mutable Date reference. "Frozen" below
    // has to be literally true — see the module docstring.
    date: new Date(game.date.getTime()),
    currency: resolveCurrency(params.currency ?? game.currency),
    settlementMode: bankerPlayer ? 'banker' : 'optimal',
    ...(bankerPlayer
      ? { bankerName: bankerPlayer.name, bankerPlayerId: bankerPlayer.id }
      : {}),
    totalPot,
    // Copy the arrays AND their element objects. balances/settlements are
    // caller-owned; a caller that recomputes or mutates them in place after
    // this call must not silently rewrite an already-built (and possibly
    // already-written) snapshot.
    balances: balances.map(b => ({ ...b })),
    settlements: settlements.map(s => ({ ...s })),
    payments,
    ...(activity.length > 0 ? { activity } : {}),
  };
}

/** The Map<string, PreferredPayment> SummaryView takes, from the stored object. */
export function paymentMapFromSnapshot(
  snapshot: SharedGameSnapshot,
): Map<string, PreferredPayment> {
  return new Map(Object.entries(snapshot.payments ?? {}));
}
