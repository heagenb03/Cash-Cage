/**
 * Item union for the Add Players modal's saved-player picker.
 *
 * No react-native import, and no import of savedPlayersService either — that would
 * pull AsyncStorage into a pure-data test. The caller pre-projects each SavedPlayer
 * down to the three primitives below, which is also what keeps SavedPickerRow's
 * comparator free of object props (see utils/savedPickerRow.ts).
 */

/** A saved player already reduced to what the row renders. */
export interface PickerRowSource {
  id: string;
  name: string;
  /** Preferred-payment badge, or null when the player has none. */
  badge: string | null;
}

export type AddPlayerPickerItem = {
  type: 'savedRow';
  /** FlatList key — the saved-player id. */
  key: string;
  id: string;
  name: string;
  badge: string | null;
  /** True when this saved player is already in the game (by link or name) — renders "Added ✓". */
  inGame: boolean;
  /** True when the row must not respond to taps (already in game, or player cap hit). */
  disabled: boolean;
  /** True for the opening row — draws the grouped panel's top edge and top corners. */
  isFirst: boolean;
  /** True for the final row — draws the panel's bottom edge and bottom corners. */
  isLast: boolean;
};

/**
 * Projects already-filtered, already-sorted saved rows into picker items.
 *
 * `isInGame` gets the whole row: the caller matches by link (`savedPlayerId`) and then
 * by name, because the add flow can create an in-game player whose name matches a saved
 * entry it was never linked to, and a "Just this game" rename keeps the link but not the name.
 */
export function buildAddPlayerPickerListData(
  rows: readonly PickerRowSource[],
  isInGame: (row: PickerRowSource) => boolean,
  atPlayerCap: boolean,
): AddPlayerPickerItem[] {
  return rows.map((r, index) => {
    const inGame = isInGame(r);
    return {
      type: 'savedRow' as const,
      key: r.id,
      id: r.id,
      name: r.name,
      badge: r.badge,
      inGame,
      disabled: inGame || atPlayerCap,
      isFirst: index === 0,
      isLast: index === rows.length - 1,
    };
  });
}
