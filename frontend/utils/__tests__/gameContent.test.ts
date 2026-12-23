import { reuseUnchanged, sameGameContent } from '@/utils/gameContent';
import type { Game } from '@/types/game';

function makeGame(id: string, overrides: Partial<Game> = {}): Game {
  return {
    id,
    name: `Game ${id}`,
    date: new Date('2026-12-20T20:00:00Z'),
    status: 'active',
    createdAt: new Date('2026-12-20T19:00:00Z'),
    currency: 'USD',
    syncedAt: new Date(1),
    players: [
      { id: 'p1', name: 'Ann', savedPlayerId: 's1' },
      { id: 'p2', name: 'Bob' },
    ],
    transactions: [
      { id: 't1', playerId: 'p1', type: 'buyin', amount: 20, timestamp: new Date('2026-12-20T20:01:00Z') },
      { id: 't2', playerId: 'p2', type: 'buyin', amount: 20, timestamp: new Date('2026-12-20T20:02:00Z') },
    ],
    activity: [
      { id: 'a1', at: new Date('2026-12-20T20:01:00Z'), kind: 'player_added', playerId: 'p1', playerName: 'Ann', to: 20 },
      { id: 'a2', at: new Date('2026-12-20T20:02:00Z'), kind: 'player_added', playerId: 'p2', playerName: 'Bob', to: 20 },
    ],
    ...overrides,
  } as Game;
}

/** A structural copy with fresh Date objects, as a second source would produce. */
function copyOf(g: Game): Game {
  return JSON.parse(JSON.stringify(g), (key, value) =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? new Date(value) : value,
  );
}

describe('sameGameContent', () => {
  it('is equal when only syncedAt differs', () => {
    const g = makeGame('g1');
    expect(sameGameContent(g, { ...copyOf(g), syncedAt: new Date(2) })).toBe(true);
  });

  it('is equal when a key is undefined on one side and absent on the other', () => {
    const g = makeGame('g1');
    const other = copyOf(g);
    other.players = other.players.map(p => ({ ...p, completedAt: undefined, defaultMethod: undefined }));
    expect(sameGameContent(g, other)).toBe(true);
  });

  it('is equal for Dates with the same instant from different objects', () => {
    const g = makeGame('g1');
    const other = copyOf(g);
    expect(other.date).not.toBe(g.date);
    expect(sameGameContent(g, other)).toBe(true);
  });

  it('is not equal when a transaction timestamp differs', () => {
    const g = makeGame('g1');
    const other = copyOf(g);
    other.transactions[0] = { ...other.transactions[0], timestamp: new Date('2026-12-20T20:05:00Z') };
    expect(sameGameContent(g, other)).toBe(false);
  });

  it('is not equal when a buy-in amount differs', () => {
    const g = makeGame('g1');
    const other = copyOf(g);
    other.transactions[0] = { ...other.transactions[0], amount: 30 };
    expect(sameGameContent(g, other)).toBe(false);
  });

  it('is not equal when currency differs', () => {
    const g = makeGame('g1');
    expect(sameGameContent(g, { ...copyOf(g), currency: 'EUR' } as Game)).toBe(false);
  });

  it('is not equal when a player is added', () => {
    const g = makeGame('g1');
    const other = copyOf(g);
    other.players = [...other.players, { id: 'p3', name: 'Cy' }];
    expect(sameGameContent(g, other)).toBe(false);
  });
});

describe('reuseUnchanged', () => {
  it('returns prev itself when nothing changed', () => {
    const prev = [makeGame('g1'), makeGame('g2')];
    const next = prev.map(g => ({ ...copyOf(g), syncedAt: new Date(9) }));
    expect(reuseUnchanged(prev, next)).toBe(prev);
  });

  it('keeps unchanged objects and takes changed ones', () => {
    const prev = [makeGame('g1'), makeGame('g2')];
    const next = [copyOf(prev[0]), { ...copyOf(prev[1]), name: 'Renamed' }];
    const out = reuseUnchanged(prev, next);
    expect(out).not.toBe(prev);
    expect(out[0]).toBe(prev[0]);
    expect(out[1]).toBe(next[1]);
  });

  it('returns a new array when a game is added, reusing the existing ones', () => {
    const prev = [makeGame('g1'), makeGame('g2')];
    const next = [copyOf(prev[0]), copyOf(prev[1]), makeGame('g3')];
    const out = reuseUnchanged(prev, next);
    expect(out).not.toBe(prev);
    expect(out).toHaveLength(3);
    expect(out[0]).toBe(prev[0]);
    expect(out[1]).toBe(prev[1]);
    expect(out[2]).toBe(next[2]);
  });

  it('returns a new array when a game is removed', () => {
    const prev = [makeGame('g1'), makeGame('g2')];
    const next = [copyOf(prev[0])];
    const out = reuseUnchanged(prev, next);
    expect(out).not.toBe(prev);
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(prev[0]);
  });

  it('returns a new array when the order changes', () => {
    const prev = [makeGame('g1'), makeGame('g2')];
    const next = [copyOf(prev[1]), copyOf(prev[0])];
    const out = reuseUnchanged(prev, next);
    expect(out).not.toBe(prev);
    expect(out[0]).toBe(prev[1]);
    expect(out[1]).toBe(prev[0]);
  });
});
