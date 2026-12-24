import type { SavedPlayer } from '@/services/savedPlayersService';

/**
 * What a rename inside a game does to the slot's saved-player binding.
 * - keep: leave savedPlayerId, methods and defaultMethod as they are.
 * - rebind: bind to this saved entry (its payment, when it has one).
 * - unbind: drop savedPlayerId, methods and defaultMethod.
 */
export type RenameBinding =
  | { kind: 'keep'; offerRename: boolean }
  | { kind: 'rebind'; saved: SavedPlayer }
  | { kind: 'unbind' };

/**
 * A rename inside a game usually fixes the spelling of the same person (bug-791): the
 * leaderboard counts a game only through savedPlayerId, so dropping the binding on a
 * spelling fix removed the game from that player's stats. A linked slot therefore keeps
 * its link unless the new name belongs to another saved player, and offers to rename the
 * saved entry when its name no longer matches exactly.
 *
 * @param current the slot's bound saved entry, looked up by savedPlayerId; undefined when
 *   the slot is unlinked or its saved entry was deleted.
 * @param newName the new name, already trimmed.
 * @param matches saved players whose name equals newName case-insensitively.
 */
export function resolveRenameBinding(
  current: SavedPlayer | undefined,
  newName: string,
  matches: SavedPlayer[],
): RenameBinding {
  if (current) {
    if (matches.length === 0) return { kind: 'keep', offerRename: true };
    if (matches.length === 1) {
      return matches[0].id === current.id
        ? { kind: 'keep', offerRename: current.name !== newName }
        : { kind: 'rebind', saved: matches[0] };
    }
    return { kind: 'unbind' };
  }
  return matches.length === 1 ? { kind: 'rebind', saved: matches[0] } : { kind: 'unbind' };
}
