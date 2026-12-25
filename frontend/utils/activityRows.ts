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
  | {
      type: 'entry';
      key: string;
      time: string;
      name?: string;
      tag: string;
      tone: ActivityTone;
      amount: string;
      detail?: string;
    }
  | { type: 'day'; key: string; label: string }
  | { type: 'full'; key: 'full' };

type AmountFormatter = (n: number) => string;

export function hasActivity(activity: readonly ActivityEntry[] | undefined): boolean {
  return (activity?.length ?? 0) > 0;
}

export type ActivityTone = 'buyin' | 'cashout' | 'removed' | 'status' | 'neutral';

export interface ActivityRowParts {
  tag: string;
  tone: ActivityTone;
  amount: string;
  detail?: string;
}

export function activityRowParts(e: ActivityEntry, formatAmount: AmountFormatter): ActivityRowParts {
  const change = (): string =>
    e.from !== undefined
      ? `${formatAmount(e.from)} \u2192 ${formatAmount(e.to ?? 0)}`
      : formatAmount(e.to ?? 0);
  switch (e.kind) {
    case 'buyin_set':
      return { tag: 'BUY-IN', tone: 'buyin', amount: change() };
    case 'cashout_set':
      return { tag: 'CASH-OUT', tone: 'cashout', amount: change() };
    case 'player_added':
      return {
        tag: 'ADDED',
        tone: 'neutral',
        amount: e.to !== undefined && e.to > 0 ? formatAmount(e.to) : '',
      };
    case 'player_removed':
      return {
        tag: 'REMOVED',
        tone: 'removed',
        amount: formatAmount(e.to ?? 0),
        ...(e.cashOut !== undefined ? { detail: `${formatAmount(e.cashOut)} out` } : {}),
      };
    case 'player_renamed':
      return { tag: 'RENAMED', tone: 'neutral', amount: '', detail: `from ${e.previousName ?? ''}` };
    case 'player_done':
      return { tag: 'DONE', tone: 'status', amount: '' };
    case 'player_back_in':
      return { tag: 'BACK IN', tone: 'status', amount: '' };
    case 'game_completed':
      return { tag: 'COMPLETED', tone: 'status', amount: '' };
    case 'game_reopened':
      return { tag: 'REOPENED', tone: 'status', amount: '' };
    default:
      return { tag: 'CHANGE', tone: 'neutral', amount: '' };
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
  selectedPlayerIds: readonly string[]; // empty = everyone
  formatAmount: AmountFormatter;
  formatTime?: (d: Date) => string;
  formatDay?: (d: Date) => string;
}): ActivityRow[] {
  const { entries, players, selectedPlayerIds, formatAmount } = params;
  const formatTime = params.formatTime ?? defaultTime;
  const formatDay = params.formatDay ?? defaultDay;

  // Newest first = reverse list order; the original index keeps keys unique.
  const shown = entries
    .map((entry, index) => ({ entry, index }))
    .filter(
      ({ entry }) =>
        selectedPlayerIds.length === 0 ||
        (entry.playerId !== undefined && selectedPlayerIds.includes(entry.playerId)),
    )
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
      ...activityRowParts(entry, formatAmount),
    };
    if (entry.playerId !== undefined) {
      const name = resolveName(entry, players);
      if (name !== undefined) row.name = name;
    } else if (entry.kind === 'game_completed' || entry.kind === 'game_reopened') {
      row.name = 'Game';
    }
    rows.push(row);
  }

  if (isActivityFull(entries)) rows.push({ type: 'full', key: 'full' });
  return rows;
}
