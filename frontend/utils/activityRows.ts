import type { ActivityEntry } from '../types/game';
import { isActivityFull } from './activityLog';

export interface ActivityPlayerRef {
  id: string;
  name: string;
}

export interface ActivityChip {
  playerId: string;
  label: string;
}

export type ActivityRow =
  | { type: 'entry'; key: string; time: string; name?: string; text: string }
  | { type: 'day'; key: string; label: string }
  | { type: 'full'; key: 'full' };

type AmountFormatter = (n: number) => string;

export function hasActivity(activity: readonly ActivityEntry[] | undefined): boolean {
  return (activity?.length ?? 0) > 0;
}

export function describeActivityEntry(e: ActivityEntry, formatAmount: AmountFormatter): string {
  switch (e.kind) {
    case 'player_added':
      return e.to !== undefined && e.to > 0 ? `added · buy-in ${formatAmount(e.to)}` : 'added';
    case 'buyin_set':
      return e.from !== undefined
        ? `buy-in ${formatAmount(e.from)} → ${formatAmount(e.to ?? 0)}`
        : `buy-in ${formatAmount(e.to ?? 0)}`;
    case 'cashout_set':
      return e.from !== undefined
        ? `cash-out ${formatAmount(e.from)} → ${formatAmount(e.to ?? 0)}`
        : `cashed out ${formatAmount(e.to ?? 0)}`;
    case 'player_removed': {
      const had = `removed · had ${formatAmount(e.to ?? 0)} in`;
      return e.cashOut !== undefined ? `${had}, ${formatAmount(e.cashOut)} out` : had;
    }
    case 'player_renamed':
      return `renamed from ${e.previousName ?? ''}`;
    case 'game_completed':
      return 'Game completed';
    case 'game_reopened':
      return 'Game reopened';
  }
}

function resolveName(e: ActivityEntry, players: readonly ActivityPlayerRef[]): string | undefined {
  const current = e.playerId !== undefined ? players.find((p) => p.id === e.playerId) : undefined;
  return current ? current.name : e.playerName;
}

export function activityChips(
  entries: readonly ActivityEntry[],
  players: readonly ActivityPlayerRef[],
): ActivityChip[] {
  const order: string[] = [];
  const storedName = new Map<string, string>();
  for (const e of entries) {
    if (e.playerId === undefined) continue;
    if (!storedName.has(e.playerId)) order.push(e.playerId);
    // Latest stored name wins (matters only for a removed player).
    storedName.set(e.playerId, e.playerName ?? '');
  }

  const current = new Map(players.map((p) => [p.id, p.name]));
  const chips = order.map((playerId) => ({
    playerId,
    label: current.get(playerId) ?? storedName.get(playerId) ?? '',
  }));

  const counts = new Map<string, number>();
  for (const c of chips) counts.set(c.label, (counts.get(c.label) ?? 0) + 1);

  return chips.map((c) =>
    (counts.get(c.label) ?? 0) > 1 && !current.has(c.playerId)
      ? { ...c, label: `${c.label} (removed)` }
      : c,
  );
}

const defaultTime = (d: Date): string =>
  d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const defaultDay = (d: Date): string =>
  d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

const dayKey = (d: Date): string => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function buildActivityRows(params: {
  entries: readonly ActivityEntry[];
  players: readonly ActivityPlayerRef[];
  selectedPlayerId: string | null;
  formatAmount: AmountFormatter;
  formatTime?: (d: Date) => string;
  formatDay?: (d: Date) => string;
}): ActivityRow[] {
  const { entries, players, selectedPlayerId, formatAmount } = params;
  const formatTime = params.formatTime ?? defaultTime;
  const formatDay = params.formatDay ?? defaultDay;

  // Newest first = reverse list order; the original index keeps keys unique.
  const shown = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => selectedPlayerId === null || entry.playerId === selectedPlayerId)
    .reverse();

  const spansDays = new Set(shown.map(({ entry }) => dayKey(entry.at))).size > 1;

  const rows: ActivityRow[] = [];
  let lastDay: string | null = null;
  for (const { entry, index } of shown) {
    if (spansDays) {
      const day = dayKey(entry.at);
      if (day !== lastDay) {
        rows.push({ type: 'day', key: `day-${index}`, label: formatDay(entry.at) });
        lastDay = day;
      }
    }
    const row: ActivityRow = {
      type: 'entry',
      key: `${index}-${entry.id}`,
      time: formatTime(entry.at),
      text: describeActivityEntry(entry, formatAmount),
    };
    if (selectedPlayerId === null && entry.playerId !== undefined) {
      const name = resolveName(entry, players);
      if (name !== undefined) row.name = name;
    }
    rows.push(row);
  }

  if (isActivityFull(entries)) rows.push({ type: 'full', key: 'full' });
  return rows;
}
