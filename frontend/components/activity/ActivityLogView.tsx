/**
 * Per-game activity log page body. Presentational: all row logic lives in
 * utils/activityRows.ts; this file only renders and owns the chip selection.
 *
 * One scroll: title, subline and chips are the FlatList's ListHeaderComponent;
 * the card look is drawn by a top cap in the list header and a bottom cap in the
 * footer (both only when there are rows), with side borders on each row, so the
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
    () => buildActivityRows({
      entries,
      players,
      selectedPlayerIds: selectedPlayerId === null ? [] : [selectedPlayerId],
      formatAmount,
    }),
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
        selectedNames={selectedName === null ? [] : [selectedName]}
        // Single-select for now; Task 7 rebuilds this view as multi-select. A tap
        // that adds a second name replaces the first.
        onChange={(names) => {
          const last = names[names.length - 1];
          setSelectedPlayerId(last === undefined ? null : chips.idByName.get(last) ?? null);
        }}
      />
      {rows.length > 0 ? <View style={styles.capTop} /> : null}
    </View>
  );

  const renderItem = ({ item, index }: { item: ActivityRow; index: number }) => {
    const first = index === 0;
    return (
      <View style={styles.cardRow}>
        <View style={[styles.rowInner, !first && styles.divider]}>
          {item.type === 'day' ? (
            <Text style={styles.dayLabel}>{item.label}</Text>
          ) : item.type === 'full' ? (
            <Text style={styles.fullText}>Activity log is full; later changes aren't listed</Text>
          ) : (
            <View style={styles.entryLine}>
              <Text style={styles.time} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                {item.time}
              </Text>
              <Text style={styles.body}>
                {item.name !== undefined ? <Text style={styles.name}>{item.name}  </Text> : null}
                <Text style={styles.change}>
                  {[item.tag, item.amount, item.detail].filter((p) => p).join('  ')}
                </Text>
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
      ListFooterComponent={rows.length > 0 ? <View style={styles.capBottom} /> : null}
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
  // The rounded ends are separate caps so every entry row has identical straight side borders
  // (per-row radii drew a stepped edge and a seam on Android).
  capTop: {
    height: 12,
    backgroundColor: card,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: border,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
  },
  capBottom: {
    height: 12,
    backgroundColor: card,
    borderBottomWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: border,
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
  },
  rowInner: { backgroundColor: 'transparent', paddingVertical: 12 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: border },
  entryLine: { backgroundColor: 'transparent', flexDirection: 'row', alignItems: 'flex-start' },
  time: {
    // 8 SpaceMono-12 characters ("12:59 PM") at 0.6em = ~58pt; longer locale strings shrink to fit.
    width: 60,
    marginRight: 8,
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
