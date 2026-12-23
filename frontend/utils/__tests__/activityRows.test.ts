import type { ActivityEntry } from '../../types/game';
import {
  activityChips,
  buildActivityRows,
  describeActivityEntry,
  hasActivity,
} from '../activityRows';

const F = (n: number) => '$' + n;
const formatTime = (d: Date) =>
  `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
const formatDay = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
const T = new Date(2026, 11, 23, 12, 0);

function entry(partial: Partial<ActivityEntry> & Pick<ActivityEntry, 'kind'>): ActivityEntry {
  return { id: `e_${Math.random()}`, at: T, ...partial };
}

describe('describeActivityEntry', () => {
  it('player_added without buy-in', () => {
    expect(describeActivityEntry(entry({ kind: 'player_added' }), F)).toBe('added');
    expect(describeActivityEntry(entry({ kind: 'player_added', to: 0 }), F)).toBe('added');
  });
  it('player_added with buy-in', () => {
    expect(describeActivityEntry(entry({ kind: 'player_added', to: 50 }), F)).toBe(
      'added · buy-in $50',
    );
  });
  it('buyin_set with and without from', () => {
    expect(describeActivityEntry(entry({ kind: 'buyin_set', from: 20, to: 50 }), F)).toBe(
      'buy-in $20 → $50',
    );
    expect(describeActivityEntry(entry({ kind: 'buyin_set', to: 50 }), F)).toBe('buy-in $50');
  });
  it('cashout_set with and without from', () => {
    expect(describeActivityEntry(entry({ kind: 'cashout_set', from: 0, to: 80 }), F)).toBe(
      'cash-out $0 → $80',
    );
    expect(describeActivityEntry(entry({ kind: 'cashout_set', to: 80 }), F)).toBe(
      'cashed out $80',
    );
  });
  it('player_removed with and without cash-out', () => {
    expect(describeActivityEntry(entry({ kind: 'player_removed', to: 40 }), F)).toBe(
      'removed · had $40 in',
    );
    expect(
      describeActivityEntry(entry({ kind: 'player_removed', to: 40, cashOut: 25 }), F),
    ).toBe('removed · had $40 in, $25 out');
  });
  it('player_renamed', () => {
    expect(
      describeActivityEntry(entry({ kind: 'player_renamed', previousName: 'Bob' }), F),
    ).toBe('renamed from Bob');
  });
  it('game rows', () => {
    expect(describeActivityEntry(entry({ kind: 'game_completed' }), F)).toBe('Game completed');
    expect(describeActivityEntry(entry({ kind: 'game_reopened' }), F)).toBe('Game reopened');
  });
});

describe('hasActivity', () => {
  it('is false for undefined and empty, true for one entry', () => {
    expect(hasActivity(undefined)).toBe(false);
    expect(hasActivity([])).toBe(false);
    expect(hasActivity([entry({ kind: 'game_completed' })])).toBe(true);
  });
});

describe('buildActivityRows', () => {
  const base = { formatAmount: F, formatTime, formatDay };
  const ann = { id: 'a', name: 'Ann' };

  it('rows are newest first and keep append order within one millisecond', () => {
    const entries = [
      entry({ kind: 'player_added', playerId: 'a', playerName: 'Ann' }),
      entry({ kind: 'player_removed', playerId: 'a', playerName: 'Ann', to: 0 }),
    ];
    const rows = buildActivityRows({ ...base, entries, players: [ann], selectedPlayerId: null });
    expect(rows.map((r) => (r.type === 'entry' ? r.text : r.type))).toEqual([
      'removed · had $0 in',
      'added',
    ]);
  });

  it('rows show the current name after a rename', () => {
    const entries = [
      entry({ kind: 'player_added', playerId: 'a', playerName: 'Ann' }),
      entry({ kind: 'player_renamed', playerId: 'a', playerName: 'Anne', previousName: 'Ann' }),
    ];
    const rows = buildActivityRows({
      ...base,
      entries,
      players: [{ id: 'a', name: 'Anne' }],
      selectedPlayerId: null,
    });
    expect(rows.map((r) => r.type === 'entry' && r.name)).toEqual(['Anne', 'Anne']);
  });

  it("a removed player's rows use the stored name; game rows have no name", () => {
    const entries = [
      entry({ kind: 'player_added', playerId: 'z', playerName: 'Zed' }),
      entry({ kind: 'game_completed' }),
    ];
    const rows = buildActivityRows({ ...base, entries, players: [ann], selectedPlayerId: null });
    expect(rows[0]).toMatchObject({ type: 'entry', text: 'Game completed' });
    expect((rows[0] as { name?: string }).name).toBeUndefined();
    expect(rows[1]).toMatchObject({ type: 'entry', name: 'Zed' });
  });

  it('entry rows carry the formatted time and unique keys for duplicate ids', () => {
    const entries = [
      entry({ id: 'activity-0', kind: 'game_completed', at: new Date(2026, 11, 23, 9, 5) }),
      entry({ id: 'activity-0', kind: 'game_reopened' }),
    ];
    const rows = buildActivityRows({ ...base, entries, players: [], selectedPlayerId: null });
    expect(rows[1]).toMatchObject({ time: '9:05' });
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });

  it('selected player filters and omits names', () => {
    const entries = [
      entry({ kind: 'player_added', playerId: 'a', playerName: 'Ann' }),
      entry({ kind: 'player_added', playerId: 'b', playerName: 'Bob' }),
      entry({ kind: 'game_completed' }),
    ];
    const rows = buildActivityRows({
      ...base,
      entries,
      players: [ann, { id: 'b', name: 'Bob' }],
      selectedPlayerId: 'a',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'entry', text: 'added' });
    expect((rows[0] as { name?: string }).name).toBeUndefined();
  });

  it('day rows appear only when entries span two days', () => {
    const late = entry({ kind: 'game_completed', at: new Date(2026, 11, 23, 23, 50) });
    const early = entry({ kind: 'game_reopened', at: new Date(2026, 11, 24, 0, 10) });
    const two = buildActivityRows({
      ...base,
      entries: [late, early],
      players: [],
      selectedPlayerId: null,
    });
    expect(two.map((r) => r.type)).toEqual(['day', 'entry', 'day', 'entry']);
    expect(two[0]).toMatchObject({ label: '12/24' });
    expect(two[2]).toMatchObject({ label: '12/23' });

    const same = buildActivityRows({
      ...base,
      entries: [late, entry({ kind: 'game_reopened', at: new Date(2026, 11, 23, 23, 55) })],
      players: [],
      selectedPlayerId: null,
    });
    expect(same.every((r) => r.type === 'entry')).toBe(true);
  });

  it('full row at exactly 1000 entries, not at 999', () => {
    const make = (n: number) =>
      Array.from({ length: n }, () => entry({ kind: 'game_completed' }));
    const at999 = buildActivityRows({ ...base, entries: make(999), players: [], selectedPlayerId: null });
    expect(at999.some((r) => r.type === 'full')).toBe(false);
    const at1000 = buildActivityRows({ ...base, entries: make(1000), players: [], selectedPlayerId: null });
    expect(at1000[at1000.length - 1]).toEqual({ type: 'full', key: 'full' });
  });

  it('full row stays when a filter hides most entries', () => {
    const entries = Array.from({ length: 1000 }, () => entry({ kind: 'game_completed' }));
    const rows = buildActivityRows({ ...base, entries, players: [ann], selectedPlayerId: 'a' });
    expect(rows).toEqual([{ type: 'full', key: 'full' }]);
  });
});

describe('activityChips', () => {
  it('one chip per player in order of first appearance, skipping game rows', () => {
    const entries = [
      entry({ kind: 'player_added', playerId: 'b', playerName: 'Bob' }),
      entry({ kind: 'game_completed' }),
      entry({ kind: 'player_added', playerId: 'a', playerName: 'Ann' }),
      entry({ kind: 'buyin_set', playerId: 'b', playerName: 'Bob', to: 5 }),
    ];
    expect(
      activityChips(entries, [
        { id: 'a', name: 'Ann' },
        { id: 'b', name: 'Robert' },
      ]),
    ).toEqual([
      { playerId: 'b', label: 'Robert' },
      { playerId: 'a', label: 'Ann' },
    ]);
  });

  it('removed Ann and current Ann get distinct labels and filter separately', () => {
    const entries = [
      entry({ kind: 'player_added', playerId: 'old', playerName: 'Ann' }),
      entry({ kind: 'player_removed', playerId: 'old', playerName: 'Ann', to: 0 }),
      entry({ kind: 'player_added', playerId: 'new', playerName: 'Ann' }),
    ];
    const players = [{ id: 'new', name: 'Ann' }];
    const chips = activityChips(entries, players);
    expect(chips).toEqual([
      { playerId: 'old', label: 'Ann (removed)' },
      { playerId: 'new', label: 'Ann' },
    ]);
    const base = { formatAmount: F, formatTime, formatDay, entries, players };
    const oldRows = buildActivityRows({ ...base, selectedPlayerId: 'old' });
    const newRows = buildActivityRows({ ...base, selectedPlayerId: 'new' });
    expect(oldRows).toHaveLength(2);
    expect(newRows).toHaveLength(1);
  });

  it('removed player alone keeps a plain label', () => {
    const entries = [entry({ kind: 'player_added', playerId: 'z', playerName: 'Zed' })];
    expect(activityChips(entries, [])).toEqual([{ playerId: 'z', label: 'Zed' }]);
  });
});
