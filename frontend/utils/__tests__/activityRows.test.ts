import type { ActivityEntry } from '../../types/game';
import {
  activityChips,
  buildActivityRows,
  activityRowParts,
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

describe('activityRowParts', () => {
  const T0 = { amount: '' };
  it.each([
    [{ kind: 'buyin_set', from: 20, to: 50 }, { tag: 'BUY-IN', tone: 'buyin', amount: '$20 → $50' }],
    [{ kind: 'buyin_set', to: 50 }, { tag: 'BUY-IN', tone: 'buyin', amount: '$50' }],
    [{ kind: 'cashout_set', from: 0, to: 80 }, { tag: 'CASH-OUT', tone: 'cashout', amount: '$0 → $80' }],
    [{ kind: 'cashout_set', to: 80 }, { tag: 'CASH-OUT', tone: 'cashout', amount: '$80' }],
    [{ kind: 'player_added', to: 50 }, { tag: 'ADDED', tone: 'neutral', amount: '$50' }],
    [{ kind: 'player_added' }, { tag: 'ADDED', tone: 'neutral', ...T0 }],
    [{ kind: 'player_added', to: 0 }, { tag: 'ADDED', tone: 'neutral', ...T0 }],
    [{ kind: 'player_removed', to: 40 }, { tag: 'REMOVED', tone: 'removed', amount: '$40' }],
    [
      { kind: 'player_removed', to: 40, cashOut: 25 },
      { tag: 'REMOVED', tone: 'removed', amount: '$40', detail: '$25 out' },
    ],
    [
      { kind: 'player_renamed', previousName: 'Bob' },
      { tag: 'RENAMED', tone: 'neutral', ...T0, detail: 'from Bob' },
    ],
    [{ kind: 'player_done' }, { tag: 'DONE', tone: 'status', ...T0 }],
    [{ kind: 'player_back_in' }, { tag: 'BACK IN', tone: 'status', ...T0 }],
    [{ kind: 'game_completed' }, { tag: 'COMPLETED', tone: 'status', ...T0 }],
    [{ kind: 'game_reopened' }, { tag: 'REOPENED', tone: 'status', ...T0 }],
  ] as const)('%j', (input, expected) => {
    expect(activityRowParts(entry(input as never), F)).toEqual(expected);
  });

  it('an unknown kind falls back to CHANGE', () => {
    expect(activityRowParts({ kind: 'mystery' } as unknown as ActivityEntry, F)).toEqual({
      tag: 'CHANGE',
      tone: 'neutral',
      amount: '',
    });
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
    const rows = buildActivityRows({ ...base, entries, players: [ann], selectedPlayerIds: [] });
    expect(rows.map((r) => (r.type === 'entry' ? r.tag : r.type))).toEqual(['REMOVED', 'ADDED']);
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
      selectedPlayerIds: [],
    });
    expect(rows.map((r) => r.type === 'entry' && r.name)).toEqual(['Anne', 'Anne']);
  });

  it("a removed player's rows use the stored name; game rows are named Game", () => {
    const entries = [
      entry({ kind: 'player_added', playerId: 'z', playerName: 'Zed' }),
      entry({ kind: 'game_completed' }),
    ];
    const rows = buildActivityRows({ ...base, entries, players: [ann], selectedPlayerIds: [] });
    expect(rows[0]).toMatchObject({ type: 'entry', tag: 'COMPLETED', name: 'Game' });
    expect(rows[1]).toMatchObject({ type: 'entry', name: 'Zed' });
  });

  it('game_reopened is named Game; other playerless entries get no name', () => {
    const entries = [
      entry({ kind: 'game_reopened' }),
      entry({ kind: 'bogus_kind' as ActivityEntry['kind'] }),
    ];
    const rows = buildActivityRows({ ...base, entries, players: [], selectedPlayerIds: [] });
    // Newest first: the unknown-kind entry is rows[0].
    expect(rows[0]).toMatchObject({ type: 'entry', tag: 'CHANGE' });
    expect(rows[0]).not.toHaveProperty('name');
    expect(rows[1]).toMatchObject({ type: 'entry', tag: 'REOPENED', name: 'Game' });
  });

  it('entry rows carry the formatted time and unique keys for duplicate ids', () => {
    const entries = [
      entry({ id: 'activity-0', kind: 'game_completed', at: new Date(2026, 11, 23, 9, 5) }),
      entry({ id: 'activity-0', kind: 'game_reopened' }),
    ];
    const rows = buildActivityRows({ ...base, entries, players: [], selectedPlayerIds: [] });
    expect(rows[1]).toMatchObject({ time: '9:05' });
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });

  it('selected players filter, and filtered rows still carry names', () => {
    const entries = [
      entry({ kind: 'player_added', playerId: 'a', playerName: 'Ann' }),
      entry({ kind: 'player_added', playerId: 'b', playerName: 'Bob' }),
      entry({ kind: 'player_added', playerId: 'c', playerName: 'Cy' }),
      entry({ kind: 'game_completed' }),
    ];
    const players = [ann, { id: 'b', name: 'Bob' }, { id: 'c', name: 'Cy' }];
    const one = buildActivityRows({ ...base, entries, players, selectedPlayerIds: ['a'] });
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ type: 'entry', tag: 'ADDED', name: 'Ann' });
    const two = buildActivityRows({ ...base, entries, players, selectedPlayerIds: ['a', 'b'] });
    expect(two.map((r) => r.type === 'entry' && r.name)).toEqual(['Bob', 'Ann']);
    expect(buildActivityRows({ ...base, entries, players, selectedPlayerIds: [] })).toHaveLength(4);
  });

  it('day rows appear only when entries span two days', () => {
    const late = entry({ kind: 'game_completed', at: new Date(2026, 11, 23, 23, 50) });
    const early = entry({ kind: 'game_reopened', at: new Date(2026, 11, 24, 0, 10) });
    const two = buildActivityRows({
      ...base,
      entries: [late, early],
      players: [],
      selectedPlayerIds: [],
    });
    expect(two.map((r) => r.type)).toEqual(['day', 'entry', 'day', 'entry']);
    expect(two[0]).toMatchObject({ label: '12/24' });
    expect(two[2]).toMatchObject({ label: '12/23' });

    const same = buildActivityRows({
      ...base,
      entries: [late, entry({ kind: 'game_reopened', at: new Date(2026, 11, 23, 23, 55) })],
      players: [],
      selectedPlayerIds: [],
    });
    expect(same.every((r) => r.type === 'entry')).toBe(true);
  });

  it('full row at exactly 1000 entries, not at 999', () => {
    const make = (n: number) =>
      Array.from({ length: n }, () => entry({ kind: 'game_completed' }));
    const at999 = buildActivityRows({ ...base, entries: make(999), players: [], selectedPlayerIds: [] });
    expect(at999.some((r) => r.type === 'full')).toBe(false);
    const at1000 = buildActivityRows({ ...base, entries: make(1000), players: [], selectedPlayerIds: [] });
    expect(at1000[at1000.length - 1]).toEqual({ type: 'full', key: 'full' });
  });

  it('full row stays when a filter hides most entries', () => {
    const entries = Array.from({ length: 1000 }, () => entry({ kind: 'game_completed' }));
    const rows = buildActivityRows({ ...base, entries, players: [ann], selectedPlayerIds: ['a'] });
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
    const oldRows = buildActivityRows({ ...base, selectedPlayerIds: ['old'] });
    const newRows = buildActivityRows({ ...base, selectedPlayerIds: ['new'] });
    expect(oldRows).toHaveLength(2);
    expect(newRows).toHaveLength(1);
  });

  it('removed player alone keeps a plain label', () => {
    const entries = [entry({ kind: 'player_added', playerId: 'z', playerName: 'Zed' })];
    expect(activityChips(entries, [])).toEqual([{ playerId: 'z', label: 'Zed' }]);
  });
});
