import type { Game } from '@/types/game';
import {
  FREE_PLAYER_CAP,
  PRO_PLAYER_CAP,
  FREE_HISTORY_LIMIT,
  playerCapFor,
  canAddMorePlayers,
  splitCompletedHistory,
  completedNewestFirst,
  visibleHistoryIds,
} from '../tierLimits';

describe('player caps', () => {
  it('exposes the documented cap values', () => {
    expect(FREE_PLAYER_CAP).toBe(12);
    // The firestore.rules ceiling sits ABOVE this (deployed at 100 on 2026-08-05,
    // confirmed by reading the published ruleset back), so the app cap can rise
    // without a rules deploy. If this test fails because someone raised
    // PRO_PLAYER_CAP, go read the LIVE rule and confirm it is at or above the new
    // cap before updating — a cap above the deployed rule causes silent, permanent
    // sync loss, and the rule's value in firestore.rules is not evidence it is deployed.
    expect(PRO_PLAYER_CAP).toBe(50);
  });

  it('resolves the cap per tier', () => {
    expect(playerCapFor(false)).toBe(12);
    expect(playerCapFor(true)).toBe(50);
  });

  it('allows adding below the cap', () => {
    expect(canAddMorePlayers(11, false)).toBe(true);
    expect(canAddMorePlayers(49, true)).toBe(true);
  });

  it('blocks adding at the cap', () => {
    expect(canAddMorePlayers(12, false)).toBe(false);
    expect(canAddMorePlayers(50, true)).toBe(false);
  });

  it('blocks adding over the cap (grandfathered state)', () => {
    expect(canAddMorePlayers(17, false)).toBe(false);
    expect(canAddMorePlayers(55, true)).toBe(false);
  });

  it('gates on count vs tier cap, never on tier alone', () => {
    // A free user below their own cap can still add.
    expect(canAddMorePlayers(0, false)).toBe(true);
  });

  it('lets a Pro user past the OLD cap of 20', () => {
    // Regression guard for the raise itself: 20 and 25 were both hard blocks before.
    expect(canAddMorePlayers(20, true)).toBe(true);
    expect(canAddMorePlayers(25, true)).toBe(true);
  });
});

describe('splitCompletedHistory', () => {
  const many = Array.from({ length: 30 }, (_, i) => `g${i}`);

  it('shows every game to Pro and hides none', () => {
    const { visible, hiddenCount } = splitCompletedHistory(many, true);
    expect(visible).toHaveLength(30);
    expect(hiddenCount).toBe(0);
  });

  it('shows the free limit and reports the remainder', () => {
    const { visible, hiddenCount } = splitCompletedHistory(many, false);
    expect(visible).toHaveLength(FREE_HISTORY_LIMIT);
    expect(hiddenCount).toBe(20);
  });

  it('keeps the newest games, in order', () => {
    const { visible } = splitCompletedHistory(many, false);
    expect(visible[0]).toBe('g0');
    expect(visible[9]).toBe('g9');
  });

  // D1 GRANDFATHER INVARIANT: display-only. The input is never mutated and no
  // game is dropped from the caller's array.
  it('never mutates or truncates the source array', () => {
    const source = [...many];
    splitCompletedHistory(source, false);
    expect(source).toHaveLength(30);
    expect(source).toEqual(many);
  });

  it('reports no hidden games below the limit', () => {
    const { visible, hiddenCount } = splitCompletedHistory(['a', 'b'], false);
    expect(visible).toEqual(['a', 'b']);
    expect(hiddenCount).toBe(0);
  });

  it('handles an empty history', () => {
    expect(splitCompletedHistory([], false)).toEqual({ visible: [], hiddenCount: 0 });
  });
});

function mk(id: string, day: number, status: 'active' | 'completed' = 'completed', currency?: string): Game {
  return {
    id,
    date: new Date(2026, 0, day),
    status,
    currency,
  } as unknown as Game;
}

describe('completedNewestFirst', () => {
  it('keeps input order for equal dates', () => {
    const out = completedNewestFirst([mk('a', 5), mk('b', 5), mk('c', 9)]);
    expect(out.map(g => g.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('visibleHistoryIds', () => {
  it('free: the 10 newest by date across currencies', () => {
    const games = Array.from({ length: 12 }, (_, i) =>
      mk(`g${i}`, i + 1, 'completed', i % 3 === 0 ? 'EUR' : 'USD'),
    );
    const ids = visibleHistoryIds(games, false);
    expect(ids.size).toBe(10);
    expect([...ids].sort()).toEqual(games.slice(2).map(g => g.id).sort());
    expect(ids.has('g3')).toBe(true); // EUR, within the newest 10
  });

  it('ignores active games', () => {
    const games = [mk('act', 28, 'active'), ...Array.from({ length: 11 }, (_, i) => mk(`g${i}`, i + 1))];
    const ids = visibleHistoryIds(games, false);
    expect(ids.has('act')).toBe(false);
    expect(ids.size).toBe(10);
  });

  it('pro: every completed id', () => {
    const games = Array.from({ length: 15 }, (_, i) => mk(`g${i}`, i + 1));
    expect(visibleHistoryIds(games, true).size).toBe(15);
  });

  it('with 3 games: all 3', () => {
    const games = [mk('a', 1), mk('b', 2), mk('c', 3)];
    expect(visibleHistoryIds(games, false).size).toBe(3);
  });
});
