import type { SavedPlayer } from '@/services/savedPlayersService';
import { Game, Transaction } from '@/types/game';
import {
  hostStats,
  playerRows,
  RECORD_ORDER,
  round2,
  tableView,
  TableRecord,
} from '../tableStats';
import { visibleRecords } from '../accountSections';
import { GameService } from '@/services/gameService';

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

interface Seat {
  sp: string;
  net: number;
  buy?: number;
}

/** A completed game; each seat buys in `buy` (default 20) and ends at net. */
const game = (id: string, day: number, seats: Seat[], month = 0): Game => {
  const players = seats.map((s, i) => ({
    id: `${id}-p${i}`,
    name: s.sp,
    savedPlayerId: s.sp,
  }));
  const transactions: Transaction[] = [];
  seats.forEach((s, i) => {
    const buy = s.buy ?? 20;
    transactions.push(tx(`${id}-b${i}`, `${id}-p${i}`, 'buyin', buy));
    transactions.push(tx(`${id}-c${i}`, `${id}-p${i}`, 'cashout', buy + s.net));
  });
  return {
    id,
    name: id,
    date: new Date(Date.UTC(2026, month, day)),
    createdAt: new Date(Date.UTC(2026, month, day)),
    status: 'completed',
    players,
    transactions,
  } as unknown as Game;
};

const saved = (...names: string[]): SavedPlayer[] =>
  names.map((n) => ({ id: n, name: n.toUpperCase() }));

const rec = (records: TableRecord[], id: string): TableRecord | undefined =>
  records.find((r) => r.id === id);

describe('round2 negative zero', () => {
  it('never returns -0', () => {
    expect(Object.is(round2(0.3 - (0.1 + 0.2)), 0)).toBe(true);
  });

  it('float-noise row net is exactly 0', () => {
    const g = {
      id: 'a',
      name: 'a',
      date: new Date('2026-01-01T00:00:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
      status: 'completed',
      players: [{ id: 'p', name: 'A', savedPlayerId: 'sp' }],
      transactions: [
        tx('1', 'p', 'buyin', 0.1),
        tx('2', 'p', 'buyin', 0.2),
        tx('3', 'p', 'cashout', 0.3),
      ],
    } as unknown as Game;
    const rows = playerRows([g], 'sp', 'USD');
    expect(Object.is(rows[0].net, 0)).toBe(true);
  });
});

describe('tableView', () => {
  it('records skip dangling ids', () => {
    const games = [game('g1', 1, [{ sp: 'alex', net: 10 }, { sp: 'sp_gone', net: 99 }])];
    const v = tableView(games, saved('alex'), 'USD');
    expect(v.records.every((r) => r.savedPlayerId !== 'sp_gone')).toBe(true);
    expect(v.leaderboard.map((r) => r.savedPlayerId)).toEqual(['alex']);
    expect(v.statsById.sp_gone).toBeUndefined();
  });

  it('a record with no qualifier is hidden', () => {
    const games = [game('g1', 1, [{ sp: 'alex', net: 0 }, { sp: 'sam', net: 0 }])];
    const v = tableView(games, saved('alex', 'sam'), 'USD');
    const ids = v.records.map((r) => r.id);
    expect(ids).not.toContain('biggestNight');
    expect(ids).not.toContain('worstNight');
    expect(ids).not.toContain('upMost');
    expect(ids).not.toContain('downMost');
    expect(ids).toContain('mostGames');
  });

  it('biggestNight tie goes to the earlier game', () => {
    const games = [
      game('g2', 8, [{ sp: 'sam', net: 50 }], 9),
      game('g1', 1, [{ sp: 'alex', net: 50 }], 9),
    ];
    const r = rec(tableView(games, saved('alex', 'sam'), 'USD').records, 'biggestNight');
    expect(r?.savedPlayerId).toBe('alex');
    expect(r?.value).toBe(50);
    expect(r?.date).toEqual(new Date(Date.UTC(2026, 9, 1)));
  });

  it('hotStreak needs 2 and flags active', () => {
    const games = [
      game('g1', 1, [{ sp: 'riley', net: 5 }]),
      game('g2', 2, [{ sp: 'riley', net: 5 }]),
      game('g3', 3, [{ sp: 'riley', net: 5 }]),
    ];
    const hot = rec(tableView(games, saved('riley'), 'USD').records, 'hotStreak');
    expect(hot?.value).toBe(3);
    expect(hot?.active).toBe(true);

    const alt = [
      game('g1', 1, [{ sp: 'riley', net: 5 }]),
      game('g2', 2, [{ sp: 'riley', net: -5 }]),
      game('g3', 3, [{ sp: 'riley', net: 5 }]),
    ];
    expect(rec(tableView(alt, saved('riley'), 'USD').records, 'hotStreak')).toBeUndefined();
  });

  it('hotStreak is not active when the run ended', () => {
    const games = [
      game('g1', 1, [{ sp: 'riley', net: 5 }]),
      game('g2', 2, [{ sp: 'riley', net: 5 }]),
      game('g3', 3, [{ sp: 'riley', net: -5 }]),
    ];
    const hot = rec(tableView(games, saved('riley'), 'USD').records, 'hotStreak');
    expect(hot?.value).toBe(2);
    expect(hot?.active).toBe(false);
  });

  it('streak tie goes to the streak whose end game is earliest', () => {
    // Sam's 2-streak ends on day 2; Alex's (different indices) ends on day 4.
    const games = [
      game('g0', 1, [{ sp: 'alex', net: -1 }]),
      game('g1', 2, [{ sp: 'sam', net: 1 }]),
      game('g2', 3, [{ sp: 'sam', net: 1 }]),
      game('g3', 4, [{ sp: 'alex', net: 1 }]),
      game('g4', 5, [{ sp: 'alex', net: 1 }]),
    ];
    const hot = rec(tableView(games, saved('alex', 'sam'), 'USD').records, 'hotStreak');
    expect(hot?.savedPlayerId).toBe('sam');
  });

  it('upMost tie goes to the player whose last game is earliest', () => {
    const games = [
      game('g1', 1, [{ sp: 'sam', net: 30 }]),
      game('g2', 2, [{ sp: 'alex', net: 30 }]),
    ];
    const r = rec(tableView(games, saved('alex', 'sam'), 'USD').records, 'upMost');
    expect(r?.savedPlayerId).toBe('sam');
  });

  it('player records carry games, wins (net > 0 only) and firstDate; row records do not', () => {
    const games = [10, 0, -5, 20].map((n, i) => game(`g${i}`, i + 1, [{ sp: 'sam', net: n }]));
    const records = tableView(games, saved('sam'), 'USD').records;
    const up = rec(records, 'upMost');
    expect(up?.games).toBe(4);
    expect(up?.wins).toBe(2);
    expect(up?.firstDate).toEqual(new Date(Date.UTC(2026, 0, 1)));
    const night = rec(records, 'biggestNight');
    expect(night).toBeDefined();
    expect(night).not.toHaveProperty('games');
    expect(night).not.toHaveProperty('wins');
    expect(night).not.toHaveProperty('firstDate');
  });

  it('biggestBuyIn reports the max single-game buy-in with date', () => {
    const games = [
      game('g1', 1, [{ sp: 'alex', net: 0, buy: 40 }]),
      game('g2', 2, [{ sp: 'sam', net: 0, buy: 100 }]),
    ];
    const r = rec(tableView(games, saved('alex', 'sam'), 'USD').records, 'biggestBuyIn');
    expect(r?.savedPlayerId).toBe('sam');
    expect(r?.value).toBe(100);
    expect(r?.date).toEqual(new Date(Date.UTC(2026, 0, 2)));
  });

  it('sharpest needs 5 games', () => {
    const four = [1, 2, 3, 4].map((d) =>
      game(`a${d}`, d, [{ sp: 'alex', net: 5 }]),
    );
    const five = [5, 5, 5, -5, -5].map((n, i) =>
      game(`s${i}`, i + 10, [{ sp: 'sam', net: n }]),
    );
    const r = rec(tableView([...four, ...five], saved('alex', 'sam'), 'USD').records, 'sharpest');
    expect(r?.savedPlayerId).toBe('sam');
    expect(r?.value).toBeCloseTo(0.6);
  });

  it('sharpest skips a 0% win rate', () => {
    const five = [-5, -5, -5, -5, -5].map((n, i) =>
      game(`s${i}`, i + 10, [{ sp: 'sam', net: n }]),
    );
    expect(rec(tableView(five, saved('sam'), 'USD').records, 'sharpest')).toBeUndefined();
  });

  it('sharpest skips 0% but keeps a positive rival', () => {
    const sam = [-5, -5, -5, -5, -5].map((n, i) =>
      game(`s${i}`, i + 10, [{ sp: 'sam', net: n }]),
    );
    const alex = [5, -5, -5, -5, -5].map((n, i) =>
      game(`a${i}`, i + 20, [{ sp: 'alex', net: n }]),
    );
    const r = rec(tableView([...sam, ...alex], saved('alex', 'sam'), 'USD').records, 'sharpest');
    expect(r?.savedPlayerId).toBe('alex');
    expect(r?.value).toBeCloseTo(0.2);
  });

  it('sharpest is hidden when nobody has 5 games', () => {
    const four = [1, 2, 3, 4].map((d) => game(`a${d}`, d, [{ sp: 'alex', net: 5 }]));
    expect(rec(tableView(four, saved('alex'), 'USD').records, 'sharpest')).toBeUndefined();
  });

  it('leaderboard order and ranks', () => {
    const games = [
      game('g1', 1, [
        { sp: 'a', net: 100 },
        { sp: 'b', net: 60 },
        { sp: 'c', net: 20 },
        { sp: 'd', net: -80 },
      ]),
      game('g2', 2, [{ sp: 'a', net: 40 }, { sp: 'c', net: 20 }]),
      game('g3', 3, [{ sp: 'a', net: 5 }, { sp: 'c', net: 20 }]),
    ];
    // a: 145 (3 games), b: 60 (1 game), c: 60 (3 games), d: -80
    const lb = tableView(games, saved('a', 'b', 'c', 'd'), 'USD').leaderboard;
    expect(lb.map((r) => r.name)).toEqual(['A', 'C', 'B', 'D']);
    expect(lb.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(lb.map((r) => r.net)).toEqual([145, 60, 60, -80]);
  });

  it('leaderboard breaks full ties by name', () => {
    const games = [game('g1', 1, [{ sp: 'zed', net: 10 }, { sp: 'amy', net: 10 }])];
    const lb = tableView(games, saved('zed', 'amy'), 'USD').leaderboard;
    expect(lb.map((r) => r.name)).toEqual(['AMY', 'ZED']);
    expect(lb.map((r) => r.rank)).toEqual([1, 2]);
  });

  it('records come out in RECORD_ORDER', () => {
    const games = [1, 2, 3, 4, 5].flatMap((d) => [
      game(`w${d}`, d, [{ sp: 'win', net: 10 }, { sp: 'lose', net: -10 }]),
    ]);
    const ids = tableView(games, saved('win', 'lose'), 'USD').records.map((r) => r.id);
    expect(ids).toEqual(RECORD_ORDER.filter((id) => ids.includes(id)));
    expect(ids.length).toBe(RECORD_ORDER.length);
  });

  it('does not mutate its input', () => {
    const games = [
      game('g2', 2, [{ sp: 'alex', net: 10 }, { sp: 'sp_gone', net: -10 }]),
      game('g1', 1, [{ sp: 'alex', net: -5 }]),
    ];
    const before = JSON.stringify(games);
    tableView(games, saved('alex'), 'USD');
    hostStats(games, 'USD');
    expect(JSON.stringify(games)).toBe(before);
  });
});

describe('record game names and streak dates', () => {
  it('biggestNight and worstNight carry the game name; biggestBuyIn does not', () => {
    const games = [
      game('gA', 1, [{ sp: 'alex', net: 50 }, { sp: 'sam', net: -30 }]),
      game('gB', 2, [{ sp: 'alex', net: 10 }, { sp: 'sam', net: -5 }]),
    ];
    const { records } = tableView(games, saved('alex', 'sam'), 'USD');
    expect(rec(records, 'biggestNight')?.gameName).toBe('gA');
    expect(rec(records, 'worstNight')?.gameName).toBe('gA');
    expect(rec(records, 'biggestBuyIn')?.gameName).toBeUndefined();
  });

  it('hotStreak carries startDate (first game of the run) and date (last game)', () => {
    const games = [
      game('g1', 1, [{ sp: 'riley', net: -5 }]),
      game('g2', 2, [{ sp: 'riley', net: 5 }]),
      game('g3', 3, [{ sp: 'riley', net: 5 }]),
      game('g4', 4, [{ sp: 'riley', net: 5 }]),
    ];
    const hot = rec(tableView(games, saved('riley'), 'USD').records, 'hotStreak');
    expect(hot?.value).toBe(3);
    expect(hot?.startDate).toEqual(new Date(Date.UTC(2026, 0, 2)));
    expect(hot?.date).toEqual(new Date(Date.UTC(2026, 0, 4)));
  });

  it('cold streak record value is its length', () => {
    const games = [
      game('g1', 1, [{ sp: 'riley', net: -5 }]),
      game('g2', 2, [{ sp: 'riley', net: -5 }]),
      game('g3', 3, [{ sp: 'riley', net: -5 }]),
    ];
    const cold = rec(tableView(games, saved('riley'), 'USD').records, 'coldStreak');
    expect(cold?.value).toBe(3);
  });

  it('streak dates do not change the active flag or visibleRecords order', () => {
    const games = [
      game('g1', 1, [{ sp: 'riley', net: 5 }]),
      game('g2', 2, [{ sp: 'riley', net: 5 }]),
      game('g3', 3, [{ sp: 'riley', net: 5 }]),
    ];
    const { records } = tableView(games, saved('riley'), 'USD');
    expect(rec(records, 'hotStreak')?.active).toBe(true);
    const present = new Set(records.map((r) => r.id));
    expect(visibleRecords(records, true).map((r) => r.id)).toEqual(
      RECORD_ORDER.filter((id) => present.has(id)),
    );
  });
});

describe('tableView cost (2.8)', () => {
  it("computes each counted game's balances once", () => {
    const seats = [
      { sp: 'a', net: 10 },
      { sp: 'b', net: -5 },
      { sp: 'c', net: -5 },
    ];
    const games = [1, 2, 3, 4].map((d) => game(`g${d}`, d, seats));
    const spy = jest.spyOn(GameService, 'calculateBalances');
    try {
      tableView(games, saved('a', 'b', 'c'), 'USD');
      expect(spy).toHaveBeenCalledTimes(4);
    } finally {
      spy.mockRestore();
    }
  });
});
