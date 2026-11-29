import { GameService } from '@/services/gameService';
import type { Game, PaymentCarrier, Player } from '@/types/game';
import { resolveDefaultMethod } from '@/utils/paymentMethods';
import { round2 } from '@/utils/tableStats';

export type EntryRef = { gameId: string; playerId: string };

export interface LinkEntry {
  ref: EntryRef;
  gameName: string;
  date: Date;
  net: number;
  currency: string | undefined;
  visible: boolean;
}

export interface LinkGroup {
  key: string;
  displayName: string;
  entries: LinkEntry[];
  gameCount: number;
}

export function normalizePlayerName(name: string): string {
  return name.trim().toLowerCase();
}

/** The living saved-player ids, or null while the saved pool has not merged yet. */
export function livingIdsOrNull(
  players: { id: string }[],
  merged: boolean,
): ReadonlySet<string> | null {
  return merged ? new Set(players.map(p => p.id)) : null;
}

/**
 * A completed game's entry that is not tied to a living saved player. With an
 * unmerged pool (`livingIds` null) any entry carrying a savedPlayerId is refused,
 * since it might point at a player that is still alive.
 */
export function isLinkableEntry(
  game: Game,
  player: Player,
  livingIds: ReadonlySet<string> | null,
): boolean {
  if (game.status !== 'completed') return false;
  if (!player.savedPlayerId) return true;
  return livingIds !== null && !livingIds.has(player.savedPlayerId);
}

function time(value: Date | string | number | undefined | null): number {
  const t = new Date(value as Date).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export function linkGroups(
  games: Game[],
  livingIds: ReadonlySet<string> | null,
  visibleIds: ReadonlySet<string> | null,
): LinkGroup[] {
  const newestFirst = [...games].sort((a, b) => time(b.date) - time(a.date));
  const byKey = new Map<string, LinkGroup>();
  for (const game of newestFirst) {
    const nets = new Map(
      GameService.calculateBalances(game).map(b => [b.playerId, b.netBalance]),
    );
    const seen = new Set<string>();
    for (const player of game.players) {
      if (!isLinkableEntry(game, player, livingIds)) continue;
      const key = normalizePlayerName(player.name);
      let group = byKey.get(key);
      if (!group) {
        group = { key, displayName: player.name.trim(), entries: [], gameCount: 0 };
        byKey.set(key, group);
      }
      group.entries.push({
        ref: { gameId: game.id, playerId: player.id },
        gameName: game.name,
        date: new Date(game.date),
        net: round2(nets.get(player.id) ?? 0),
        currency: game.currency || undefined,
        visible: visibleIds === null || visibleIds.has(game.id),
      });
      if (!seen.has(key)) {
        seen.add(key);
        group.gameCount += 1;
      }
    }
  }
  return [...byKey.values()].sort(
    (a, b) =>
      b.gameCount - a.gameCount || a.displayName.localeCompare(b.displayName),
  );
}

export function orderForTarget(
  groups: LinkGroup[],
  targetName: string,
): LinkGroup[] {
  const key = normalizePlayerName(targetName);
  return [
    ...groups.filter(g => g.key === key),
    ...groups.filter(g => g.key !== key),
  ];
}

export function matchingGroup(
  groups: LinkGroup[],
  name: string,
): LinkGroup | undefined {
  const key = normalizePlayerName(name);
  return groups.find(g => g.key === key);
}

export function distinctGameCount(refs: EntryRef[]): number {
  return new Set(refs.map(r => r.gameId)).size;
}

/** The payment details of the referenced entry in the newest game that has any. */
export function latestPaymentAmong(
  games: Game[],
  refs: EntryRef[],
): PaymentCarrier | undefined {
  const byId = new Map(games.map(g => [g.id, g]));
  let best: { t: number; entry: Player } | undefined;
  for (const ref of refs) {
    const game = byId.get(ref.gameId);
    const entry = game?.players.find(p => p.id === ref.playerId);
    if (!game || !entry || !resolveDefaultMethod(entry)) continue;
    const t = time(game.date);
    if (!best || t > best.t) best = { t, entry };
  }
  if (!best) return undefined;
  return { methods: best.entry.methods, defaultMethod: best.entry.defaultMethod };
}
