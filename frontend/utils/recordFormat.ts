import { netBalanceDisplay } from '@/utils/formatUtils';
import Colors from '@/constants/Colors';
import type { RecordId, TableRecord } from '@/utils/tableStats';

export const RECORD_LABELS: Record<RecordId, string> = {
  biggestNight: 'BIGGEST NIGHT',
  worstNight: 'WORST NIGHT',
  upMost: 'UP THE MOST',
  downMost: 'DOWN THE MOST',
  mostGames: 'MOST GAMES',
  hotStreak: 'HOT STREAK',
  coldStreak: 'COLD STREAK',
  biggestBuyIn: 'BIGGEST BUY-IN',
  sharpest: 'SHARPEST',
};

const SIGNED: ReadonlySet<RecordId> = new Set<RecordId>([
  'biggestNight',
  'worstNight',
  'upMost',
  'downMost',
]);

const GREEN = Colors.dark.statUp;
const RED = Colors.dark.statDown;

/** "W3" / "L4" streak label. */
export function formatStreakLabel(kind: 'W' | 'L', n: number): string {
  return `${kind}${n}`;
}

export interface RecordFormatters {
  formatAmount: (n: number) => string;
  formatAmountCompact: (n: number) => string;
}

export function formatRecordValue(r: TableRecord, fmt: RecordFormatters): string {
  if (SIGNED.has(r.id)) return netBalanceDisplay(r.value, fmt.formatAmountCompact);
  if (r.id === 'biggestBuyIn') return fmt.formatAmount(r.value);
  if (r.id === 'mostGames') return `${r.value} ${r.value === 1 ? 'game' : 'games'}`;
  if (r.id === 'hotStreak' || r.id === 'coldStreak') return formatStreakLabel(r.id === 'hotStreak' ? 'W' : 'L', r.value);
  return `${Math.round(r.value * 100)}%`;
}

export function recordValueColor(r: TableRecord): string | undefined {
  if (r.id === 'hotStreak') return GREEN;
  if (r.id === 'coldStreak') return RED;
  if (!SIGNED.has(r.id)) return undefined;
  return r.value > 0 ? GREEN : r.value < 0 ? RED : undefined;
}
