import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useAuth } from '@/contexts/AuthContext';
import { isStatLocked } from '@/utils/statGate';
import { formatShortDate } from '@/utils/formatUtils';
import { RECORD_LABELS, formatRecordValue, recordValueColor } from '@/utils/recordFormat';
import type { TableRecord } from '@/utils/tableStats';

interface Props {
  records: TableRecord[];
  onPressPlayer: (id: string) => void;
}

export default function TableRecordsBoard({ records, onPressPlayer }: Props) {
  const { formatAmount, formatAmountCompact } = useCurrency();
  const { isPro } = useAuth();

  const fmt = { formatAmount, formatAmountCompact };
  const valueText = (r: TableRecord): string => formatRecordValue(r, fmt);
  const valueColor = recordValueColor;

  const visible = records.filter((r) => !isStatLocked(r.id, isPro));

  return (
    <View style={styles.board}>
      {visible.map((r) => {
        const label = RECORD_LABELS[r.id];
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
                {r.date ? <Text style={styles.date}>{formatShortDate(r.date)}</Text> : null}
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
