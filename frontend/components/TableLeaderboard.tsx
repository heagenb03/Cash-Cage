import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useAuth } from '@/contexts/AuthContext';
import { isStatLocked } from '@/utils/statGate';
import { netBalanceDisplay } from '@/utils/formatUtils';
import type { LeaderboardRow } from '@/utils/tableStats';

const GREEN = '#00D66F';
const RED = '#FF3B5C';
const GOLD = '#D4AF37';

interface Props {
  rows: LeaderboardRow[];
  onPressPlayer: (id: string) => void;
}

export default function TableLeaderboard({ rows, onPressPlayer }: Props) {
  const { formatAmountCompact } = useCurrency();
  const { isPro } = useAuth();

  if (isStatLocked('leaderboard', isPro)) return null;

  return (
    <View style={styles.list}>
      {rows.map((row) => (
        <Pressable
          key={row.savedPlayerId}
          onPress={() => onPressPlayer(row.savedPlayerId)}
          accessibilityRole="button"
          accessibilityLabel={`${row.name} stats, rank ${row.rank}`}
          style={styles.row}
        >
          <View style={styles.left}>
            <Text style={[styles.rank, row.rank === 1 ? { color: GOLD } : null]}>{row.rank}</Text>
            <View style={styles.nameCol}>
              <Text style={styles.name} numberOfLines={1}>{row.name}</Text>
              <Text style={styles.games}>{`${row.games} ${row.games === 1 ? 'game' : 'games'}`}</Text>
            </View>
          </View>
          <Text
            style={[
              styles.net,
              row.net > 0 ? { color: GREEN } : row.net < 0 ? { color: RED } : null,
            ]}
          >
            {netBalanceDisplay(row.net, formatAmountCompact)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: 'transparent' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    backgroundColor: 'transparent',
  },
  rank: {
    width: 22,
    fontSize: 14,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.6)',
    backgroundColor: 'transparent',
  },
  name: {
    fontSize: 16,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.92)',
    backgroundColor: 'transparent',
    flexShrink: 1,
  },
  nameCol: { flexShrink: 1, backgroundColor: 'transparent' },
  games: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 2,
    backgroundColor: 'transparent',
  },
  net: {
    fontSize: 15,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.92)',
    marginLeft: 12,
    backgroundColor: 'transparent',
  },
});
