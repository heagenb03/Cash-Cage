import { Player, PlayerBalance } from '@/types/game';
import { buildActiveGameListData } from '@/utils/activeGameListData';

const mkPlayer = (id: string, name: string, completed = false): Player =>
  ({ id, name, ...(completed ? { completedAt: new Date('2026-01-01T00:00:00Z') } : {}) } as Player);

const mkBalance = (playerId: string): PlayerBalance =>
  ({ playerId, playerName: playerId, totalBuyins: 10, totalCashouts: 0, netBalance: -10 } as PlayerBalance);

describe('buildActiveGameListData', () => {
  it('emits the players header and an empty item for no players', () => {
    const items = buildActiveGameListData({ players: [], balances: [] });
    expect(items).toEqual([
      { type: 'sectionHeader', key: 'header-players', label: 'players' },
      { type: 'empty', key: 'empty-players', label: 'No players yet', icon: 'person-outline' },
    ]);
  });

  it('emits one active row keyed by player id', () => {
    const items = buildActiveGameListData({ players: [mkPlayer('p1', 'Ada')], balances: [] });
    expect(items.map(i => [i.type, i.key])).toEqual([
      ['sectionHeader', 'header-players'],
      ['activePlayer', 'p1'],
    ]);
  });

  it('preserves roster order across many active players', () => {
    const items = buildActiveGameListData({
      players: [mkPlayer('p1', 'Ada'), mkPlayer('p2', 'Bob'), mkPlayer('p3', 'Cyd')],
      balances: [],
    });
    expect(items.filter(i => i.type === 'activePlayer').map(i => i.key)).toEqual(['p1', 'p2', 'p3']);
  });

  it('omits the completed header entirely when nobody has cashed out', () => {
    const items = buildActiveGameListData({ players: [mkPlayer('p1', 'Ada')], balances: [] });
    expect(items.some(i => i.key === 'header-completed')).toBe(false);
  });

  it('splits active from completed and orders the sections', () => {
    const items = buildActiveGameListData({
      players: [mkPlayer('p1', 'Ada'), mkPlayer('p2', 'Bob', true), mkPlayer('p3', 'Cyd')],
      balances: [],
    });
    expect(items.map(i => [i.type, i.key])).toEqual([
      ['sectionHeader', 'header-players'],
      ['activePlayer', 'p1'],
      ['activePlayer', 'p3'],
      ['sectionHeader', 'header-completed'],
      ['completedPlayer', 'p2'],
    ]);
  });

  it('emits the empty item when every player has completed', () => {
    const items = buildActiveGameListData({
      players: [mkPlayer('p1', 'Ada', true)],
      balances: [],
    });
    expect(items.map(i => i.type)).toEqual(['sectionHeader', 'empty', 'sectionHeader', 'completedPlayer']);
  });

  it('attaches each player’s balance and leaves it undefined when absent', () => {
    const items = buildActiveGameListData({
      players: [mkPlayer('p1', 'Ada'), mkPlayer('p2', 'Bob')],
      balances: [mkBalance('p1')],
    });
    const rows = items.filter(i => i.type === 'activePlayer') as any[];
    expect(rows[0].balance).toEqual(mkBalance('p1'));
    expect(rows[1].balance).toBeUndefined();
  });

  it('flags the banker only in banker mode', () => {
    const players = [mkPlayer('p1', 'Ada'), mkPlayer('p2', 'Bob')];
    const banker = buildActiveGameListData({
      players,
      balances: [],
      settlementMode: 'banker',
      bankerPlayerId: 'p2',
    });
    expect((banker.filter(i => i.type === 'activePlayer') as any[]).map(r => r.isBanker)).toEqual([false, true]);

    const direct = buildActiveGameListData({
      players,
      balances: [],
      settlementMode: 'direct',
      bankerPlayerId: 'p2',
    });
    expect((direct.filter(i => i.type === 'activePlayer') as any[]).every(r => !r.isBanker)).toBe(true);
  });
});

describe('buildActiveGameListData sorting', () => {
  const done = (id: string, name: string, completedAt: unknown): Player =>
    ({ id, name, completedAt } as unknown as Player);
  const bal = (playerId: string, netBalance: number): PlayerBalance =>
    ({ playerId, playerName: playerId, totalBuyins: 0, totalCashouts: 0, netBalance } as PlayerBalance);
  const keys = (items: ReturnType<typeof buildActiveGameListData>, type: string) =>
    items.filter(i => i.type === type).map(i => i.key);

  it('defaults keep add order for active and newest-first for completed', () => {
    const items = buildActiveGameListData({
      players: [
        mkPlayer('a2', 'Zed'),
        mkPlayer('a1', 'Amy'),
        done('c1', 'One', new Date('2026-01-01')),
        done('c2', 'Two', new Date('2026-01-03')),
        done('c3', 'Three', new Date('2026-01-02')),
      ],
      balances: [],
    });
    expect(keys(items, 'activePlayer')).toEqual(['a2', 'a1']);
    expect(keys(items, 'completedPlayer')).toEqual(['c2', 'c3', 'c1']);
  });

  it('name sorts active players case-insensitively', () => {
    const items = buildActiveGameListData({
      players: [mkPlayer('p1', 'bob'), mkPlayer('p2', 'Ada'), mkPlayer('p3', 'cyd')],
      balances: [],
      activeSort: 'name',
    });
    expect(keys(items, 'activePlayer')).toEqual(['p2', 'p1', 'p3']);
  });

  it('recently left puts invalid completedAt last', () => {
    const items = buildActiveGameListData({
      players: [
        done('bad', 'Bad', new Date('nope')),
        done('jan2', 'Jan2', new Date('2026-01-02')),
        done('jan3', 'Jan3', '2026-01-03T00:00:00Z'),
      ],
      balances: [],
    });
    expect(keys(items, 'completedPlayer')).toEqual(['jan3', 'jan2', 'bad']);
  });

  it('net sorts completed highest first, ties by name', () => {
    const d = new Date('2026-01-01');
    const items = buildActiveGameListData({
      players: [done('p1', 'Zed', d), done('p2', 'Amy', d), done('p3', 'Bo', d), done('p4', 'Cy', d)],
      balances: [bal('p1', 5), bal('p2', 5), bal('p3', 20)],
      completedSort: 'net',
    });
    expect(keys(items, 'completedPlayer')).toEqual(['p3', 'p2', 'p1', 'p4']);
  });

  it('does not mutate players', () => {
    const players = [mkPlayer('p1', 'bob'), mkPlayer('p2', 'Ada')];
    const before = [...players];
    buildActiveGameListData({ players, balances: [], activeSort: 'name' });
    expect(players).toEqual(before);
  });
});
