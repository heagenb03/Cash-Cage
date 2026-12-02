import { formatMonthYear, formatShortDate } from './formatUtils';
import { PlayerGameRow, round2 } from './tableStats';

/** Vertical padding callers pass to `yScale`. */
export const PAD = 6;
/** Right inset so the last game's dot and cursor are not clipped at the SVG edge. */
export const X_INSET_RIGHT = 6;

/** Width of the y-label column left of a chart's plot. */
export const Y_LABEL_W = 48;
/** Width of one x-axis date label. */
export const X_LABEL_W = 56;

export type ChartRange = 'last10' | 'year' | 'all';

export const CHART_RANGES: readonly ChartRange[] = ['last10', 'year', 'all'];

export const RANGE_BUTTON_LABEL: Record<ChartRange, string> = {
  last10: 'Last 10',
  year: '1 year',
  all: 'All',
};

/** Idle caption: the window's date span, e.g. "Mar 2025 – Nov 2026"; one game shows its short date. */
export function windowSpanCaption(win: { date: Date }[]): string {
  if (win.length === 0) return '';
  const first = win[0].date;
  const last = win[win.length - 1].date;
  if (win.length === 1) return formatShortDate(first);
  if (first.getFullYear() === last.getFullYear() && first.getMonth() === last.getMonth()) {
    return formatMonthYear(first);
  }
  return `${formatMonthYear(first)} – ${formatMonthYear(last)}`;
}

/** Spoken form of the window span for a11y labels; collapses a one-month span like the caption. Always en-US. */
export function windowSpanSpoken(win: { date: Date }[]): string {
  if (win.length === 0) return '';
  const first = win[0].date;
  const last = win[win.length - 1].date;
  if (win.length === 1) return formatShortDate(first);
  if (first.getFullYear() === last.getFullYear() && first.getMonth() === last.getMonth()) {
    return formatMonthYear(first);
  }
  return `from ${formatMonthYear(first)} to ${formatMonthYear(last)}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Rows (oldest first) inside the range. `year` keeps games up to exactly 365 days old. */
export function windowRows<T extends { date: Date }>(rows: T[], range: ChartRange, now: Date): T[] {
  if (range === 'all') return rows;
  if (range === 'last10') return rows.slice(-10);
  const cutoff = now.getTime() - 365 * DAY_MS;
  return rows.filter((r) => r.date.getTime() >= cutoff);
}

/** Running net per game, rebased to start at 0 at the window's first game. */
export function windowRunningNet(rows: PlayerGameRow[]): number[] {
  let total = 0;
  return rows.map((r) => {
    total = round2(total + r.net);
    return total;
  });
}

export interface YScale {
  min: number;
  max: number;
  yOf: (v: number) => number;
}

/** Y scale over `points` plus the $0 anchor; a zero range widens to 1. */
export function yScale(points: number[], height: number, pad: number): YScale {
  const min = Math.min(0, ...points);
  const max = Math.max(0, ...points);
  const range = max - min || 1;
  const inner = height - 2 * pad;
  return { min, max, yOf: (v) => pad + ((max - v) / range) * inner };
}

/** Axis ticks top to bottom: [max, 0, min], dropping any too close to the 0 line. */
export function yTicks(scale: YScale, minGapPx = 14): number[] {
  const zeroY = scale.yOf(0);
  const far = (v: number): boolean =>
    v !== 0 && Math.abs(scale.yOf(v) - zeroY) >= minGapPx;
  const ticks: number[] = [];
  if (far(scale.max)) ticks.push(scale.max);
  ticks.push(0);
  if (far(scale.min)) ticks.push(scale.min);
  return ticks;
}

/** X of game `index`: the anchor sits at x=0, game i at (i+1)*w/n. */
export function gameX(index: number, plotWidth: number, games: number): number {
  return ((index + 1) * plotWidth) / games;
}

/** Nearest game to `x`, clamped to [0, games-1]. */
export function gameIndexAtX(x: number, plotWidth: number, games: number): number {
  const i = Math.round(x / (plotWidth / games)) - 1;
  return Math.min(Math.max(i, 0), games - 1);
}

/** Indices to label on the x axis: first, middle, last (deduped for small counts). */
export function xLabelIndices(games: number): number[] {
  if (games <= 0) return [];
  const set = new Set([0, Math.floor((games - 1) / 2), games - 1]);
  return [...set].sort((a, b) => a - b);
}

export function formatAxisDate(date: Date, sameYear: boolean): string {
  if (sameYear) {
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  const month = date.toLocaleDateString('en-US', { month: 'short' });
  const yy = String(date.getFullYear() % 100).padStart(2, '0');
  return `${month} '${yy}`;
}

/** True when every row falls in one calendar year. */
export function axisSameYear(rows: { date: Date }[]): boolean {
  if (rows.length === 0) return true;
  const y = rows[0].date.getFullYear();
  return rows.every((r) => r.date.getFullYear() === y);
}
