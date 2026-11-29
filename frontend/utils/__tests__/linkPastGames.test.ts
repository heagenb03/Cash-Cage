import { Game, Player, Transaction } from '@/types/game';
import {
  distinctGameCount,
  isLinkableEntry,
  latestPaymentAmong,
  linkGroups,
  livingIdsOrNull,
  matchingGroup,
  orderForTarget,
} from '../linkPastGames';

const tx = (
  id: string,
  playerId: string,
  type: 'buyin' | 'cashout',
  amount: number,
): Transaction => ({
  id,
  playerId,
  type,
  amount,
  timestamp: new Date('2026-01-01T00:00:00Z'),
});

const makeGame = (
  id: string,
  date: string,
  players: Player[],
  extra: Partial<Game> = {},
): Game =>
  ({
    id,
    name: `Game ${id}`,
    date: new Date(date),
    createdAt: new Date(date),
    status: 'completed',
    players,
    transactions: [],
    ...extra,
  }) as Game;

describe('isLinkableEntry', () => {
  const done = makeGame('g', '2026-01-01', []);
  const plain: Player = { id: 'p', name: 'Mike' };
  const saved: Player = { id: 'p', name: 'Mike', savedPlayerId: 'sp1' };

  it('is true for a completed entry with no savedPlayerId', () => {
    expect(isLinkableEntry(done, plain, new Set())).toBe(true);
  });
  it('is false when the game is active', () => {
    const active = makeGame('g', '2026-01-01', [], { status: 'active' });
    expect(isLinkableEntry(active, plain, new Set())).toBe(false);
  });
  it('is false when savedPlayerId is living', () => {
    expect(isLinkableEntry(done, saved, new Set(['sp1']))).toBe(false);
  });
  it('is true when savedPlayerId is not living', () => {
    expect(isLinkableEntry(done, saved, new Set(['other']))).toBe(true);
  });
  it('is false for a saved entry when livingIds is null', () => {
    expect(isLinkableEntry(done, saved, null)).toBe(false);
  });
  it('is true for an unsaved entry when livingIds is null', () => {
    expect(isLinkableEntry(done, plain, null)).toBe(true);
  });
});

describe('livingIdsOrNull', () => {
  it('returns null when not merged', () => {
    expect(livingIdsOrNull([{ id: 'a' }], false)).toBeNull();
  });
  it('returns a set when merged', () => {
    const s = livingIdsOrNull([{ id: 'a' }], true);
    expect(s?.has('a')).toBe(true);
  });
});

describe('linkGroups', () => {
  const g1 = makeGame('g1', '2026-01-01', [{ id: 'a', name: 'Mike' }], {
    transactions: [tx('t1', 'a', 'buyin', 20), tx('t2', 'a', 'cashout', 35.456)],
    currency: 'USD',
  });
  const g2 = makeGame('g2', '2026-02-01', [{ id: 'a', name: ' mike ' }], {
    currency: '',
  });
  const g3 = makeGame('g3', '2026-03-01', [{ id: 'a', name: 'MIKE' }]);

  it('groups case/space variants and takes displayName from the newest game', () => {
    const groups = linkGroups([g1, g2, g3], new Set(), null);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('mike');
    expect(groups[0].gameCount).toBe(3);
    expect(groups[0].displayName).toBe('MIKE');
  });

  it('orders entries newest first and computes rounded net', () => {
    const [group] = linkGroups([g1, g2, g3], new Set(), null);
    expect(group.entries.map(e => e.ref.gameId)).toEqual(['g3', 'g2', 'g1']);
    expect(group.entries[2].net).toBe(15.46);
    expect(group.entries[2].currency).toBe('USD');
    expect(group.entries[1].currency).toBeUndefined();
    expect(group.entries[2].gameName).toBe('Game g1');
  });

  it('counts a game with two unlinked same-name entries once', () => {
    const g = makeGame('g', '2026-01-01', [
      { id: 'a', name: 'Mike' },
      { id: 'b', name: 'mike' },
    ]);
    const [group] = linkGroups([g], new Set(), null);
    expect(group.entries).toHaveLength(2);
    expect(group.gameCount).toBe(1);
  });

  it('sorts by gameCount desc then displayName asc', () => {
    const g = makeGame('g', '2026-01-01', [
      { id: 'a', name: 'Zed' },
      { id: 'b', name: 'Amy' },
      { id: 'c', name: 'Bob' },
    ]);
    const h = makeGame('h', '2026-01-02', [{ id: 'a', name: 'Zed' }]);
    expect(linkGroups([g, h], new Set(), null).map(x => x.displayName)).toEqual([
      'Zed',
      'Amy',
      'Bob',
    ]);
  });

  it('sets visible from visibleIds', () => {
    const all = linkGroups([g1, g2], new Set(), null)[0].entries;
    expect(all.every(e => e.visible)).toBe(true);
    const some = linkGroups([g1, g2], new Set(), new Set(['g1']))[0].entries;
    expect(some.find(e => e.ref.gameId === 'g1')?.visible).toBe(true);
    expect(some.find(e => e.ref.gameId === 'g2')?.visible).toBe(false);
  });

  it('skips non-linkable entries', () => {
    const g = makeGame('g', '2026-01-01', [
      { id: 'a', name: 'Mike', savedPlayerId: 'sp1' },
    ]);
    expect(linkGroups([g], new Set(['sp1']), null)).toEqual([]);
  });
});

describe('orderForTarget / matchingGroup', () => {
  const g = makeGame('g', '2026-01-01', [
    { id: 'a', name: 'Amy' },
    { id: 'b', name: 'Bob' },
    { id: 'c', name: 'Mike' },
  ]);
  const groups = linkGroups([g], new Set(), null);

  it('puts the target group first and keeps the rest in order', () => {
    expect(orderForTarget(groups, '  MIKE ').map(x => x.key)).toEqual([
      'mike',
      'amy',
      'bob',
    ]);
  });
  it('matches by normalized name', () => {
    expect(matchingGroup(groups, 'Mike')?.key).toBe('mike');
    expect(matchingGroup(groups, 'Zed')).toBeUndefined();
  });
});

describe('distinctGameCount', () => {
  it('counts distinct games', () => {
    expect(
      distinctGameCount([
        { gameId: 'g1', playerId: 'a' },
        { gameId: 'g1', playerId: 'b' },
        { gameId: 'g2', playerId: 'a' },
      ]),
    ).toBe(2);
  });
});

describe('latestPaymentAmong', () => {
  const jan = makeGame('jan', '2026-01-01', [
    { id: 'a', name: 'Mike', methods: { venmo: '@old' }, defaultMethod: 'venmo' },
  ]);
  const mar = makeGame('mar', '2026-03-01', [{ id: 'a', name: 'Mike' }]);
  const feb = makeGame('feb', '2026-02-01', [
    { id: 'a', name: 'Mike', methods: { zelle: 'x@y' }, defaultMethod: 'zelle' },
  ]);
  const refs = [
    { gameId: 'jan', playerId: 'a' },
    { gameId: 'mar', playerId: 'a' },
    { gameId: 'feb', playerId: 'a' },
  ];

  it('returns the newest paying entry', () => {
    expect(latestPaymentAmong([jan, mar, feb], refs)).toEqual({
      methods: { zelle: 'x@y' },
      defaultMethod: 'zelle',
    });
  });
  it('returns undefined with no paying entry', () => {
    expect(
      latestPaymentAmong([mar], [{ gameId: 'mar', playerId: 'a' }]),
    ).toBeUndefined();
  });
});
