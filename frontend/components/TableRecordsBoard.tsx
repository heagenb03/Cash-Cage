import React from 'react';
import { View } from '@/components/Themed';
import StatCard from '@/components/StatCard';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useAuth } from '@/contexts/AuthContext';
import { isStatLocked } from '@/utils/statGate';
import { formatDayRange, formatMonthYear, formatShortDate } from '@/utils/formatUtils';
import { RECORD_LABELS, formatRecordValue, recordValueColor } from '@/utils/recordFormat';
import type { TableRecord } from '@/utils/tableStats';

interface Props {
  records: TableRecord[];
  onPressPlayer: (id: string) => void;
}

function recordDetail(r: TableRecord): string | undefined {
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
  const datePart =
    r.startDate && r.date
      ? formatDayRange(r.startDate, r.date)
      : r.date
        ? formatShortDate(r.date)
        : undefined;
  const detail = [datePart, r.gameName].filter(Boolean).join(' · ');
  return detail || undefined;
}

export default function TableRecordsBoard({ records, onPressPlayer }: Props) {
  const { formatAmount, formatAmountCompact } = useCurrency();
  const { isPro } = useAuth();

  const fmt = { formatAmount, formatAmountCompact };
  const visible = records.filter((r) => !isStatLocked(r.id, isPro));

  return (
    <View style={{ backgroundColor: 'transparent' }}>
      {visible.map((r) => {
        const label = RECORD_LABELS[r.id];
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
          />
        );
      })}
    </View>
  );
}
