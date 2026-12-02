import React from 'react';
import { StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';

const GAP = 8;

interface TileData {
  label: string;
  value: string;
  valueColor?: string;
  sub?: string | null;
}

interface StatTileProps extends TileData {
  width: number;
  testID?: string;
}

export default function StatTile({
  label,
  value,
  valueColor,
  sub,
  width,
  testID,
}: StatTileProps) {
  return (
    <View style={[styles.tile, { width }]} testID={testID}>
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={[styles.value, valueColor ? { color: valueColor } : null]}
        numberOfLines={1}
      >
        {value}
      </Text>
      {sub ? (
        <Text style={styles.sub} numberOfLines={2}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

interface StatTileGridProps {
  width: number;
  tiles: Array<TileData & { key: string }>;
}

export function StatTileGrid({ width, tiles }: StatTileGridProps) {
  const tileWidth = Math.floor((width - GAP * 2) / 3);
  return (
    <View style={styles.grid}>
      {tiles.map(({ key, ...tile }) => (
        <StatTile key={key} {...tile} width={tileWidth} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GAP,
    backgroundColor: 'transparent',
  },
  tile: {
    backgroundColor: '#1A1A1A',
    borderWidth: 1,
    borderColor: '#2A2A2A',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 10,
  },
  label: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    color: 'rgba(176,114,187,0.65)',
    marginBottom: 6,
    backgroundColor: 'transparent',
  },
  value: {
    fontFamily: 'SpaceMono',
    fontSize: 17,
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
  sub: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 4,
    backgroundColor: 'transparent',
  },
});
