import type { ActivityEntry, Game } from '../../types/game';
import { ACTIVITY_LOG_CAP, appendActivity, isActivityFull } from '../activityLog';

const NOW = new Date('2026-12-23T10:00:00Z');

function makeGame(activity?: ActivityEntry[]): Game {
  return {
    id: 'g1',
    name: 'Game',
    date: NOW,
    status: 'active',
    players: [],
    transactions: [],
    createdAt: NOW,
    activity,
  };
}

function seed(n: number): ActivityEntry[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `seed_${i}`,
    at: NOW,
    kind: 'buyin_set' as const,
    to: i,
  }));
}

describe('appendActivity', () => {
  it('on a game with no activity creates a one-entry list', () => {
    const game = makeGame();
    appendActivity(game, { kind: 'player_added', playerId: 'p1', playerName: 'Ann', to: 20 }, NOW);
    expect(game.activity).toHaveLength(1);
    expect(game.activity![0].kind).toBe('player_added');
    expect(game.activity![0].at).toBe(NOW);
    expect(game.activity![0].id).toMatch(/^act_\d+_/);
  });

  it('replaces the array instead of mutating it', () => {
    const game = makeGame();
    appendActivity(game, { kind: 'game_completed' }, NOW);
    const before = game.activity;
    appendActivity(game, { kind: 'game_reopened' }, NOW);
    expect(game.activity).not.toBe(before);
    expect(before).toHaveLength(1);
  });

  it('keeps append order', () => {
    const game = makeGame();
    appendActivity(game, { kind: 'player_added', playerId: 'a' }, NOW);
    appendActivity(game, { kind: 'buyin_set', playerId: 'a' }, NOW);
    appendActivity(game, { kind: 'player_removed', playerId: 'a' }, NOW);
    expect(game.activity!.map((e) => e.kind)).toEqual(['player_added', 'buyin_set', 'player_removed']);
  });

  it('stores entry 1000 and drops entry 1001', () => {
    const game = makeGame(seed(999));
    appendActivity(game, { kind: 'cashout_set', to: 1000 }, NOW);
    appendActivity(game, { kind: 'cashout_set', to: 1001 }, NOW);
    expect(game.activity).toHaveLength(ACTIVITY_LOG_CAP);
    expect(game.activity![ACTIVITY_LOG_CAP - 1].to).toBe(1000);
  });

  it('leaves no undefined fields', () => {
    const game = makeGame();
    appendActivity(game, { kind: 'game_completed', playerId: undefined, from: undefined }, NOW);
    const values = Object.values(game.activity![0]);
    expect(values).not.toContain(undefined);
    expect(Object.keys(game.activity![0]).sort()).toEqual(['at', 'id', 'kind']);
  });
});

describe('isActivityFull', () => {
  it('is false at 999, true at 1000, false for undefined', () => {
    expect(isActivityFull(seed(999))).toBe(false);
    expect(isActivityFull(seed(1000))).toBe(true);
    expect(isActivityFull(undefined)).toBe(false);
  });
});
