import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useAuth } from '@/contexts/AuthContext';
import { isStatLocked } from '@/utils/statGate';
import { netBalanceDisplay } from '@/utils/formatUtils';
import type { RecordId, TableRecord } from '@/utils/tableStats';

const LABELS: Record<RecordId, string> = {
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

const GREEN = '#00D66F';
const RED = '#FF3B5C';

// Single-game records show their date, formatted as PlayerStatsSheet does.
const formatDate = (d: Date): string =>
  isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

interface Props {
  records: TableRecord[];
  onPressPlayer: (id: string) => void;
}

export default function TableRecordsBoard({ records, onPressPlayer }: Props) {
  const { formatAmount, formatAmountCompact } = useCurrency();
  const { isPro } = useAuth();

  const valueText = (r: TableRecord): string => {
    if (SIGNED.has(r.id)) return netBalanceDisplay(r.value, formatAmountCompact);
    if (r.id === 'biggestBuyIn') return formatAmount(r.value);
    if (r.id === 'mostGames') return `${r.value} ${r.value === 1 ? 'game' : 'games'}`;
    if (r.id === 'hotStreak' || r.id === 'coldStreak') return `${r.value} in a row`;
    return `${Math.round(r.value * 100)}%`;
  };

  const valueColor = (r: TableRecord): string | undefined => {
    if (!SIGNED.has(r.id)) return undefined;
    return r.value > 0 ? GREEN : r.value < 0 ? RED : undefined;
  };

  const visible = records.filter((r) => !isStatLocked(r.id, isPro));

  return (
    <View style={styles.board}>
      {visible.map((r) => {
        const label = LABELS[r.id];
        return (
          <View key={r.id} style={styles.card}>
            <Text style={styles.label}>{`${label}${r.active ? ' 🔥' : ''}`}</Text>
            <View style={styles.row}>
              <Pressable
                onPress={() => onPressPlayer(r.savedPlayerId)}
                accessibilityRole="button"
                accessibilityLabel={`${r.name}, ${label} record`}
                hitSlop={8}
              >
                <Text style={styles.name} numberOfLines={1}>{r.name}</Text>
              </Pressable>
              <View style={styles.valueWrap}>
                <Text style={[styles.value, valueColor(r) ? { color: valueColor(r) } : null]}>
                  {valueText(r)}
                </Text>
                {r.date ? <Text style={styles.date}>{formatDate(r.date)}</Text> : null}
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  board: { backgroundColor: 'transparent' },
  card: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  label: {
    fontSize: 9,
    fontWeight: '700',
    color: 'rgba(176,114,187,0.65)',
    letterSpacing: 1.5,
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  name: {
    fontSize: 16,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.92)',
    backgroundColor: 'transparent',
    flexShrink: 1,
  },
  valueWrap: { alignItems: 'flex-end', backgroundColor: 'transparent', marginLeft: 12 },
  value: {
    fontSize: 15,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.92)',
    backgroundColor: 'transparent',
  },
  date: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 2,
    backgroundColor: 'transparent',
  },
});
