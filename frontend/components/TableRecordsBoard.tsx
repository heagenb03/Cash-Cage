import React from 'react';
import { View } from '@/components/Themed';
import StatCard from '@/components/StatCard';
import LockedStatCard from '@/components/LockedStatCard';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useAuth } from '@/contexts/AuthContext';
import type { PaywallTrigger } from '@/utils/paywallTrigger';
import { statAccess } from '@/utils/statGate';
import { formatDayRange, formatMonthYear, formatShortDate } from '@/utils/formatUtils';
import { RECORD_LABELS, formatRecordValue, recordValueColor } from '@/utils/recordFormat';
import type { TableRecord } from '@/utils/tableStats';
import { shouldHideRepeatedDate } from '@/utils/gameName';

interface Props {
  records: TableRecord[];
  onPressPlayer: (id: string) => void;
  onLockedPress?: (trigger: PaywallTrigger) => void;
}

export function recordDetail(r: TableRecord): string | undefined {
  switch (r.id) {
    case 'upMost':
    case 'downMost':
      return r.games != null ? `${r.games} ${r.games === 1 ? 'game' : 'games'}` : undefined;
    case 'mostGames':
      {
        const m = r.firstDate ? formatMonthYear(r.firstDate) : '';
        return m ? `since ${m}` : undefined;
      }
    case 'sharpest':
      return r.games != null && r.wins != null ? `${r.wins} of ${r.games} won` : undefined;
    default:
      break;
  }
  const repeatsDate = !r.startDate && !!r.date && !!r.gameName && shouldHideRepeatedDate(r.gameName, r.date);
  const datePart = repeatsDate
    ? undefined
    : r.startDate && r.date
      ? formatDayRange(r.startDate, r.date)
      : r.date
        ? formatShortDate(r.date)
        : undefined;
  const detail = [datePart, r.gameName].filter(Boolean).join(' · ');
  return detail || undefined;
}

export default function TableRecordsBoard({ records, onPressPlayer, onLockedPress }: Props) {
  const { formatAmount, formatAmountCompact } = useCurrency();
  const { isPro, isTrialing } = useAuth();

  const fmt = { formatAmount, formatAmountCompact };

  return (
    <View style={{ backgroundColor: 'transparent' }}>
      {records.map((r) => {
        const label = RECORD_LABELS[r.id];
        const access = statAccess(r.id, isPro, isTrialing);
        if (access === 'locked') {
          return (
            <LockedStatCard
              key={r.id}
              label={label}
              name={r.name}
              onPressName={() => onPressPlayer(r.savedPlayerId)}
              nameAccessibilityLabel={`${r.name}, ${label} record`}
              onPress={() => onLockedPress?.({ kind: 'stat', id: r.id, label })}
            />
          );
        }
        return (
          <StatCard
            key={r.id}
            label={label}
            title={r.name}
            onPressTitle={() => onPressPlayer(r.savedPlayerId)}
            titleAccessibilityLabel={`${r.name}, ${label} record`}
            value={formatRecordValue(r, fmt)}
            valueColor={recordValueColor(r)}
            detail={recordDetail(r)}
            tag={access === 'tagged'}
          />
        );
      })}
    </View>
  );
}
