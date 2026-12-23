/**
 * Per-game activity log page body. Presentational: all row logic lives in
 * utils/activityRows.ts; this file only renders and owns the chip selection.
 *
 * One scroll: title, subline and chips are the FlatList's ListHeaderComponent;
 * the card look (side borders, first/last radius) is drawn per row so the
 * virtualized list still reads as a single card.
 */
import React, { useMemo, useState } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import PlayerFilterChips from '@/components/summary/PlayerFilterChips';
import Colors from '@/constants/Colors';
import type { ActivityEntry } from '@/types/game';
import {
  activityChips,
  buildActivityRows,
  type ActivityPlayerRef,
  type ActivityRow,
} from '@/utils/activityRows';

export interface ActivityLogViewProps {
  gameName: string;
  entries: readonly ActivityEntry[];
  players: readonly ActivityPlayerRef[];
  formatAmount: (n: number) => string;
}

interface ChipModel {
  names: string[];
  idByName: Map<string, string>;
  nameById: Map<string, string>;
}

// PlayerFilterChips keys and selects by name, so labels must be unique.
function buildChipModel(entries: readonly ActivityEntry[], players: readonly ActivityPlayerRef[]): ChipModel {
  const names: string[] = [];
  const idByName = new Map<string, string>();
  const nameById = new Map<string, string>();
  for (const chip of activityChips(entries, players)) {
    if (chip.label === '') continue; // malformed shared data; its rows still render
    let label = chip.label;
    for (let n = 2; idByName.has(label); n += 1) label = `${chip.label} (${n})`;
    names.push(label);
    idByName.set(label, chip.playerId);
    nameById.set(chip.playerId, label);
  }
  return { names, idByName, nameById };
}

export default function ActivityLogView({
  gameName,
  entries,
  players,
  formatAmount,
}: ActivityLogViewProps) {
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);

  const chips = useMemo(() => buildChipModel(entries, players), [entries, players]);
  const rows = useMemo(
    () => buildActivityRows({ entries, players, selectedPlayerId, formatAmount }),
    [entries, players, selectedPlayerId, formatAmount],
  );

  const selectedName = selectedPlayerId !== null ? chips.nameById.get(selectedPlayerId) ?? null : null;
  const count = entries.length;

  const header = (
    <View style={styles.header}>
      <Text style={styles.title}>Activity</Text>
      <Text style={styles.subline}>
        {gameName} · {count} {count === 1 ? 'change' : 'changes'}
      </Text>
      <PlayerFilterChips
        names={chips.names}
        selectedName={selectedName}
        onSelect={(name) => setSelectedPlayerId(name === null ? null : chips.idByName.get(name) ?? null)}
      />
    </View>
  );

  const renderItem = ({ item, index }: { item: ActivityRow; index: number }) => {
    const first = index === 0;
    const last = index === rows.length - 1;
    return (
      <View style={[styles.cardRow, first && styles.cardFirst, last && styles.cardLast]}>
        <View style={[styles.rowInner, !first && styles.divider]}>
          {item.type === 'day' ? (
            <Text style={styles.dayLabel}>{item.label}</Text>
          ) : item.type === 'full' ? (
            <Text style={styles.fullText}>Activity log is full; later changes aren't listed</Text>
          ) : (
            <View style={styles.entryLine}>
              <Text style={styles.time}>{item.time}</Text>
              <Text style={styles.body}>
                {item.name !== undefined ? <Text style={styles.name}>{item.name}  </Text> : null}
                <Text style={styles.change}>{item.text}</Text>
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  };

  return (
    <FlatList
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={renderItem}
      ListHeaderComponent={header}
      contentContainerStyle={styles.content}
    />
  );
}

const { card, border, purp, textMuted, textPrimary, textSecondary } = Colors.dark;

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingBottom: 32 },
  header: { backgroundColor: 'transparent' },
  title: { fontSize: 28, fontWeight: 'bold', color: purp },
  subline: { fontSize: 14, color: textMuted, marginTop: 4, marginBottom: 16 },
  cardRow: {
    backgroundColor: card,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: border,
    paddingHorizontal: 14,
  },
  cardFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    paddingTop: 4,
  },
  cardLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
    paddingBottom: 4,
  },
  rowInner: { backgroundColor: 'transparent', paddingVertical: 12 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: border },
  entryLine: { backgroundColor: 'transparent', flexDirection: 'row', alignItems: 'flex-start' },
  time: {
    width: 46,
    fontFamily: 'SpaceMono',
    fontSize: 12,
    color: textMuted,
    backgroundColor: 'transparent',
  },
  body: { flex: 1, backgroundColor: 'transparent' },
  name: { fontSize: 14, fontWeight: '600', color: textPrimary, backgroundColor: 'transparent' },
  change: { fontFamily: 'SpaceMono', fontSize: 13, color: textSecondary, backgroundColor: 'transparent' },
  dayLabel: { fontSize: 12, fontWeight: '600', color: textMuted, backgroundColor: 'transparent' },
  fullText: { fontSize: 13, color: textMuted, backgroundColor: 'transparent' },
});
