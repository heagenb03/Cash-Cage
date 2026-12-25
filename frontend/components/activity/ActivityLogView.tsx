/**
 * Per-game activity log page body. Presentational: all row logic lives in
 * utils/activityRows.ts; this file only renders and owns the multi-select chip selection.
 *
 * One scroll: stats row, filter chips and the ACTIVITY header are the FlatList's
 * ListHeaderComponent; rows are flat with a bottom rule. `gameName` is accepted for the
 * shared page's back-compat but no longer rendered.
 */
import React, { useMemo, useState } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import GameStatsRow from '@/components/GameStatsRow';
import PlayerFilterChips from '@/components/summary/PlayerFilterChips';
import SummaryHudHeader from '@/components/summary/SummaryHudHeader';
import Colors from '@/constants/Colors';
import type { ActivityEntry } from '@/types/game';
import type { GameStats } from '@/utils/gameStats';
import {
  activityChips,
  buildActivityRows,
  type ActivityPlayerRef,
  type ActivityRow,
  type ActivityTone,
} from '@/utils/activityRows';

export interface ActivityLogViewProps {
  gameName: string;
  entries: readonly ActivityEntry[];
  players: readonly ActivityPlayerRef[];
  formatAmount: (n: number) => string;
  stats?: GameStats;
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
  entries,
  players,
  formatAmount,
  stats,
}: ActivityLogViewProps) {
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>([]);

  const chips = useMemo(() => buildChipModel(entries, players), [entries, players]);
  // Ids no longer in the chip model (e.g. after a shared-link refresh) are dropped; none left = everyone.
  const activeIds = useMemo(
    () => selectedPlayerIds.filter((id) => chips.nameById.has(id)),
    [selectedPlayerIds, chips],
  );
  const selectedNames = useMemo(
    () => activeIds.map((id) => chips.nameById.get(id) as string),
    [activeIds, chips],
  );
  const rows = useMemo(
    () => buildActivityRows({ entries, players, selectedPlayerIds: activeIds, formatAmount }),
    [entries, players, activeIds, formatAmount],
  );

  const header = (
    <View style={[styles.header, !stats && styles.headerNoStats]}>
      {stats ? (
        <View style={styles.statsWrap}>
          <GameStatsRow stats={stats} formatAmount={formatAmount} />
        </View>
      ) : null}
      {chips.names.length > 0 ? <SummaryHudHeader label="FILTER BY PLAYER" /> : null}
      <PlayerFilterChips
        names={chips.names}
        selectedNames={selectedNames}
        onChange={(names) =>
          setSelectedPlayerIds(
            names.flatMap((n) => {
              const id = chips.idByName.get(n);
              return id === undefined ? [] : [id];
            }),
          )
        }
      />
      <SummaryHudHeader label="ACTIVITY" />
    </View>
  );

  const renderItem = ({ item }: { item: ActivityRow }) => {
    if (item.type === 'day') {
      return (
        <View style={styles.row}>
          <Text style={styles.dayLabel}>{item.label}</Text>
        </View>
      );
    }
    if (item.type === 'full') {
      return (
        <View style={styles.row}>
          <Text style={styles.fullText}>Activity log is full; later changes aren't listed</Text>
        </View>
      );
    }
    return (
      <View style={styles.row}>
        <View style={styles.left}>
          <Text style={[styles.tag, { color: toneColor[item.tone] }]} numberOfLines={1}>
            {item.tag}
          </Text>
          <Text style={styles.time} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {item.time}
          </Text>
        </View>
        <View style={styles.middle}>
          {item.name !== undefined ? (
            <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
          ) : null}
          {item.detail ? <Text style={styles.detail}>{item.detail}</Text> : null}
        </View>
        {item.amount !== '' ? (
          <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {item.amount}
          </Text>
        ) : null}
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

const toneColor: Record<ActivityTone, string> = {
  buyin: Colors.dark.purp,
  cashout: Colors.dark.statUp,
  removed: Colors.dark.statDown,
  status: Colors.dark.warning,
  neutral: Colors.dark.textSecondary,
};

const { border, textMuted, textPrimary, textSecondary } = Colors.dark;

// Air above the FILTER BY PLAYER header: under the stats row in a game, under the back row on a
// shared link. One value, so both log pages space their first section the same.
const FIRST_SECTION_GAP = 28;

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingBottom: 32 },
  header: { backgroundColor: 'transparent' },
  // No stats row above (shared link): give the first section header its own air.
  headerNoStats: { marginTop: FIRST_SECTION_GAP },
  statsWrap: { backgroundColor: 'transparent', marginBottom: FIRST_SECTION_GAP },
  row: {
    backgroundColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: border,
  },
  left: { width: 84, backgroundColor: 'transparent' },
  tag: {
    fontSize: 10,
    fontWeight: 'bold',
    letterSpacing: 1.5,
    backgroundColor: 'transparent',
  },
  time: {
    marginTop: 3,
    fontFamily: 'SpaceMono',
    fontSize: 12,
    color: textMuted,
    backgroundColor: 'transparent',
  },
  middle: { flex: 1, minWidth: 64, backgroundColor: 'transparent' },
  name: { fontSize: 15, fontWeight: '600', color: textPrimary, backgroundColor: 'transparent' },
  detail: { fontSize: 13, color: textSecondary, backgroundColor: 'transparent' },
  amount: {
    flexShrink: 1,
    fontSize: 16,
    // Pinned: on Android adjustsFontSizeToFit shrinks the box with the glyphs, so a
    // shrunk amount sat a few px high against its row (22 = the unshrunk 16pt line).
    lineHeight: 22,
    fontWeight: 'bold',
    fontFamily: 'SpaceMono',
    color: textPrimary,
    backgroundColor: 'transparent',
  },
  dayLabel: {
    fontSize: 11,
    fontWeight: 'bold',
    color: Colors.dark.purp,
    letterSpacing: 3,
    textTransform: 'uppercase',
    backgroundColor: 'transparent',
  },
  fullText: { fontSize: 13, color: textMuted, backgroundColor: 'transparent' },
});
