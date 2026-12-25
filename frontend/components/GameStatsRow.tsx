import React from 'react';
import { StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import type { GameStats, MoneyState } from '@/utils/gameStats';

type Tone = 'normal' | 'good' | 'warn';

export interface MoneyCell {
  label: 'TO CASH OUT' | 'BALANCED' | 'SHORT' | 'OVER';
  value: string;
  tone: Tone;
}

export function moneyCell(money: MoneyState, formatAmount: (n: number) => string): MoneyCell {
  switch (money.kind) {
    case 'toCashOut':
      return { label: 'TO CASH OUT', value: formatAmount(money.amount), tone: 'normal' };
    case 'balanced':
      return { label: 'BALANCED', value: '✓', tone: 'good' };
    case 'short':
      return { label: 'SHORT', value: formatAmount(money.amount), tone: 'warn' };
    case 'over':
      return {
        label: 'OVER',
        value: formatAmount(money.amount),
        tone: money.withinTolerance ? 'normal' : 'warn',
      };
  }
}

const toneColor: Record<Tone, string> = {
  normal: Colors.dark.textPrimary,
  good: Colors.dark.statUp,
  warn: Colors.dark.warning,
};

function moneyAccessibilityLabel(money: MoneyState, formatAmount: (n: number) => string): string {
  switch (money.kind) {
    case 'toCashOut':
      return `To cash out, ${formatAmount(money.amount)}`;
    case 'balanced':
      return 'Balanced';
    case 'short':
      return `Short, ${formatAmount(money.amount)}`;
    case 'over':
      return `Over, ${formatAmount(money.amount)}`;
  }
}

interface Props {
  stats: GameStats;
  formatAmount: (n: number) => string;
}

export default function GameStatsRow({ stats, formatAmount }: Props) {
  const cell = moneyCell(stats.money, formatAmount);
  const pot = formatAmount(stats.pot);

  return (
    <View style={styles.row}>
      <View
        style={styles.column}
        accessible
        accessibilityLabel={`Pot, ${pot}`}
      >
        <Text style={styles.label} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>POT</Text>
        <Text style={[styles.value, { color: toneColor.normal }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {pot}
        </Text>
      </View>
      <View style={styles.divider} />
      <View
        style={styles.column}
        accessible
        accessibilityLabel={
          stats.isCompleted
            ? `Players, ${stats.playerCount}`
            : `Still in, ${stats.stillIn} of ${stats.playerCount}`
        }
      >
        <Text style={styles.label} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{stats.isCompleted ? 'PLAYERS' : 'STILL IN'}</Text>
        <Text style={[styles.value, { color: toneColor.normal }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {stats.isCompleted ? (
            stats.playerCount
          ) : (
            <>
              {stats.stillIn}
              <Text style={styles.of}> of </Text>
              {stats.playerCount}
            </>
          )}
        </Text>
      </View>
      <View style={styles.divider} />
      <View
        style={styles.column}
        accessible
        accessibilityLabel={moneyAccessibilityLabel(stats.money, formatAmount)}
      >
        <Text style={styles.label} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{cell.label}</Text>
        <Text style={[styles.value, { color: toneColor[cell.tone] }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {cell.value}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: 'transparent',
  },
  column: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
    backgroundColor: 'transparent',
  },
  divider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: Colors.dark.border,
  },
  label: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: 'bold',
    color: Colors.dark.purp,
    textTransform: 'uppercase',
    letterSpacing: 3,
    backgroundColor: 'transparent',
  },
  value: {
    fontSize: 24,
    fontWeight: 'bold',
    marginTop: 4,
    backgroundColor: 'transparent',
  },
  of: {
    fontSize: 16,
    fontWeight: '500',
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
});
