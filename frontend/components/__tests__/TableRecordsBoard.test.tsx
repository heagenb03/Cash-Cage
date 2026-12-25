import React from 'react';
import { Pressable } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const mockAuth = { isPro: true, isTrialing: false };
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('@/contexts/CurrencyContext', () => ({
  useCurrency: () => ({
    formatAmount: (n: number) => `$${n}`,
    formatAmountCompact: (n: number) => `$${n}`,
  }),
}));

import TableRecordsBoard, { recordDetail } from '@/components/TableRecordsBoard';
import { Text } from '@/components/Themed';
import { formatDayRange, formatShortDate } from '@/utils/formatUtils';
import { defaultGameName } from '@/utils/gameName';
import type { PaywallTrigger } from '@/utils/paywallTrigger';
import type { TableRecord } from '@/utils/tableStats';

function render(records: TableRecord[], onPressPlayer = jest.fn(), onLockedPress?: (t: PaywallTrigger) => void) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<TableRecordsBoard records={records} onPressPlayer={onPressPlayer} onLockedPress={onLockedPress} />);
  });
  return r.root;
}
const texts = (root: any) => root.findAllByType(Text).map((t: any) => t.props.children);

const D1 = new Date(2026, 2, 4);
const D2 = new Date(2026, 2, 9);

describe('TableRecordsBoard', () => {
  beforeEach(() => {
    mockAuth.isPro = true;
    mockAuth.isTrialing = false;
  });

  it('night record detail is "date · game name"', () => {
    const root = render([
      { id: 'biggestNight', savedPlayerId: 's1', name: 'Mike', value: 120, date: D1, gameName: 'Friday Game' },
    ]);
    expect(texts(root)).toContain(`${formatShortDate(D1)} · Friday Game`);
  });

  it('streak record detail is the date range; one date for a same-day range', () => {
    const range = render([
      { id: 'hotStreak', savedPlayerId: 's1', name: 'Mike', value: 3, startDate: D1, date: D2 },
    ]);
    expect(texts(range)).toContain(formatDayRange(D1, D2));
    expect(formatDayRange(D1, D2)).not.toBe(formatShortDate(D2));
    const same = render([
      { id: 'hotStreak', savedPlayerId: 's1', name: 'Mike', value: 1, startDate: D1, date: new Date(2026, 2, 4, 20) },
    ]);
    expect(texts(same)).toContain(formatShortDate(D1));
  });

  it('biggest buy-in detail is the date only', () => {
    const root = render([{ id: 'biggestBuyIn', savedPlayerId: 's1', name: 'Mike', value: 500, date: D1 }]);
    expect(texts(root)).toContain(formatShortDate(D1));
    expect(texts(root).some((t: any) => String(t).includes('·'))).toBe(false);
  });

  it('player records show games, since month, or wins of games', () => {
    const base = { savedPlayerId: 's1', name: 'Mike', value: 9 };
    expect(texts(render([{ ...base, id: 'upMost', games: 12 }]))).toContain('12 games');
    expect(texts(render([{ ...base, id: 'downMost', games: 1 }]))).toContain('1 game');
    expect(
      texts(render([{ ...base, id: 'mostGames', firstDate: new Date(2025, 2, 4) }])),
    ).toContain('since Mar 2025');
    expect(
      texts(render([{ ...base, id: 'sharpest', games: 12, wins: 9 }])),
    ).toContain('9 of 12 won');
  });

  it('mostGames with an invalid firstDate renders no detail line', () => {
    const t = texts(
      render([{ savedPlayerId: 's1', name: 'Mike', value: 9, id: 'mostGames', firstDate: new Date(NaN) }]),
    );
    expect(t.some((x: any) => String(x).includes('since'))).toBe(false);
  });

  it('pressing the name calls onPressPlayer with the saved player id', () => {
    const onPress = jest.fn();
    const root = render([{ id: 'mostGames', savedPlayerId: 's1', name: 'Mike', value: 9 }], onPress);
    const btn = root.findAllByType(Pressable)[0];
    expect(btn.props.accessibilityLabel).toBe('Mike, MOST GAMES record');
    act(() => btn.props.onPress());
    expect(onPress).toHaveBeenCalledWith('s1');
  });

  describe('access states', () => {
    const night: TableRecord = { id: 'biggestNight', savedPlayerId: 's1', name: 'Mike', value: 120, date: D1, gameName: 'Friday Game' };
    const streak: TableRecord = { id: 'hotStreak', savedPlayerId: 's2', name: 'Ana', value: 3, startDate: D1, date: D2 };

    it('free host: free record is open, Pro record is locked without value or dates', () => {
      mockAuth.isPro = false;
      const t = texts(render([night, streak]));
      expect(t).toContain(`${formatShortDate(D1)} · Friday Game`);
      expect(t).toContain('HOT STREAK');
      expect(t).toContain('Ana');
      expect(t).not.toContain(formatDayRange(D1, D2));
      expect(t.some((x: any) => String(x).includes('3'))).toBe(false);
    });

    it('free host: locked card press and name press', () => {
      mockAuth.isPro = false;
      const onPlayer = jest.fn();
      const onLocked = jest.fn();
      const root = render([streak], onPlayer, onLocked);
      const card = root.findAllByType(Pressable).find((p: any) => p.props.accessibilityLabel === 'Hot streak, Pro stat')!;
      act(() => card.props.onPress());
      expect(onLocked).toHaveBeenCalledWith({ kind: 'stat', id: 'hotStreak', label: 'HOT STREAK' });
      const name = root.findAllByType(Pressable).find((p: any) => p.props.accessibilityLabel === 'Ana, HOT STREAK record')!;
      act(() => name.props.onPress());
      expect(onPlayer).toHaveBeenCalledWith('s2');
    });

    it('trial host: Pro record shows value and PRO tag, free record has no tag', () => {
      mockAuth.isTrialing = true;
      const t = texts(render([streak]));
      expect(t).toContain('PRO');
      expect(t).toContain(formatDayRange(D1, D2));
      expect(texts(render([night]))).not.toContain('PRO');
    });

    it('paid Pro: no PRO text', () => {
      expect(texts(render([night, streak]))).not.toContain('PRO');
    });
  });
});

describe('recordDetail date hiding', () => {
  const year = new Date().getFullYear();
  const current = new Date(year, 2, 4, 12);
  const previous = new Date(year - 1, 2, 4, 12);
  const rec = (gameName: string, date: Date): TableRecord => ({
    id: 'biggestNight',
    savedPlayerId: 's1',
    name: 'Ada',
    value: 100,
    date,
    gameName,
  });

  it('date-named current-year game shows the name only', () => {
    const name = defaultGameName(current);
    expect(recordDetail(rec(name, current))).toBe(name);
  });

  it('custom name keeps the date', () => {
    expect(recordDetail(rec('Friday Night', current))).toBe(`${formatShortDate(current)} \u00B7 Friday Night`);
  });

  it('date-named previous-year game keeps the date', () => {
    const name = defaultGameName(previous);
    expect(recordDetail(rec(name, previous))).toBe(`${formatShortDate(previous)} \u00B7 ${name}`);
  });
});
