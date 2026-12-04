/**
 * Item union for the active game screen's player list: a Players header, active rows
 * (or an empty item), then an optional Completed header and its rows.
 *
 * No react-native import — jest-expo/node has no RN renderer.
 */
import type { SortOption } from '@/components/SortControl';
import { Player, PlayerBalance } from '@/types/game';
import { toMs } from '@/utils/reminderSchedule';

export type ActiveSortKey = 'added' | 'name';
export type CompletedSortKey = 'recentlyLeft' | 'name' | 'net';

export const ACTIVE_SORT_OPTIONS: readonly SortOption<ActiveSortKey>[] = [
  { key: 'added', label: 'Added' },
  { key: 'name', label: 'Name' },
];

export const COMPLETED_SORT_OPTIONS: readonly SortOption<CompletedSortKey>[] = [
  { key: 'recentlyLeft', label: 'Recently left' },
  { key: 'name', label: 'Name' },
  { key: 'net', label: 'Net' },
];

const byName = (a: Player, b: Player): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

export type ActiveGameListItem =
  | { type: 'sectionHeader'; key: string; label: 'players' | 'completed' }
  | { type: 'activePlayer'; key: string; player: Player; balance?: PlayerBalance; isBanker: boolean }
  | { type: 'completedPlayer'; key: string; player: Player; balance?: PlayerBalance }
  | { type: 'empty'; key: string; label: string; icon: string };

export interface ActiveGameListParams {
  players: readonly Player[];
  balances: readonly PlayerBalance[];
  settlementMode?: string;
  bankerPlayerId?: string;
  activeSort?: ActiveSortKey;
  completedSort?: CompletedSortKey;
}

/**
 * `label` on sectionHeader is a discriminant, not display copy — the Players header
 * carries an add-player action and the Completed header does not, so renderItem needs
 * to tell them apart. Handlers never live in the items (they would make this impure).
 */
export function buildActiveGameListData({
  players,
  balances,
  settlementMode,
  bankerPlayerId,
  activeSort = 'added',
  completedSort = 'recentlyLeft',
}: ActiveGameListParams): ActiveGameListItem[] {
  const balanceById = new Map(balances.map(b => [b.playerId, b]));
  const active = players.filter(p => !p.completedAt);
  const completed = players.filter(p => p.completedAt);

  // Array.prototype.sort is stable, so ties keep `players` order. Sorts act on the
  // filtered copies; `players` itself is never mutated.
  if (activeSort === 'name') active.sort(byName);

  if (completedSort === 'name') {
    completed.sort(byName);
  } else if (completedSort === 'net') {
    const net = (p: Player) => balanceById.get(p.id)?.netBalance ?? 0;
    completed.sort((a, b) => net(b) - net(a) || byName(a, b));
  } else {
    const left = (p: Player) => toMs(p.completedAt);
    completed.sort((a, b) => {
      const ma = left(a);
      const mb = left(b);
      if (ma === null && mb === null) return 0;
      if (ma === null) return 1;
      if (mb === null) return -1;
      return mb - ma;
    });
  }

  const items: ActiveGameListItem[] = [
    { type: 'sectionHeader', key: 'header-players', label: 'players' },
  ];

  if (active.length === 0) {
    items.push({
      type: 'empty',
      key: 'empty-players',
      label: 'No players yet',
      icon: 'person-outline',
    });
  } else {
    active.forEach(player => {
      items.push({
        type: 'activePlayer',
        key: player.id,
        player,
        balance: balanceById.get(player.id),
        isBanker: settlementMode === 'banker' && bankerPlayerId === player.id,
      });
    });
  }

  if (completed.length > 0) {
    items.push({ type: 'sectionHeader', key: 'header-completed', label: 'completed' });
    completed.forEach(player => {
      items.push({
        type: 'completedPlayer',
        key: player.id,
        player,
        balance: balanceById.get(player.id),
      });
    });
  }

  return items;
}
