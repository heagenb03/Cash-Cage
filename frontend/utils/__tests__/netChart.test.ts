import {
  gameIndexAtX,
  gameX,
  samplePoints,
  windowSpanCaption,
  windowSpanSpoken,
  windowRows,
  windowRunningNet,
  yScale,
} from '../netChart';
import { PlayerGameRow } from '../tableStats';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-15T12:00:00Z');

const row = (net: number, date: Date = NOW): PlayerGameRow => ({
  gameId: `g${net}-${date.getTime()}`,
  gameName: 'G',
  date,
  net,
  buyIn: 20,
});

const rowsOf = (n: number): PlayerGameRow[] =>
  Array.from({ length: n }, (_, i) => row(i + 1, new Date(NOW.getTime() - (n - i) * DAY)));

describe('windowRows', () => {
  it('all returns every row', () => {
    expect(windowRows(rowsOf(12), 'all', NOW)).toHaveLength(12);
  });
  it('last10 with 4 rows returns 4; with 12 returns the last 10 in order', () => {
    expect(windowRows(rowsOf(4), 'last10', NOW)).toHaveLength(4);
    const all = rowsOf(12);
    expect(windowRows(all, 'last10', NOW)).toEqual(all.slice(2));
  });
  it('year keeps a game exactly 365 days old and drops one 365 days + 1 ms old', () => {
    const keep = row(1, new Date(NOW.getTime() - 365 * DAY));
    const drop = row(2, new Date(NOW.getTime() - 365 * DAY - 1));
    expect(windowRows([drop, keep], 'year', NOW)).toEqual([keep]);
  });
  it('year returns [] when nothing is in the past year', () => {
    expect(windowRows([row(1, new Date(NOW.getTime() - 400 * DAY))], 'year', NOW)).toEqual([]);
  });
});

describe('windowRunningNet', () => {
  it('rebases to the window: [10,-5,20] → [10,5,25]', () => {
    expect(windowRunningNet([row(10), row(-5), row(20)])).toEqual([10, 5, 25]);
  });
  it('[] → []', () => {
    expect(windowRunningNet([])).toEqual([]);
  });
});

describe('yScale', () => {
  it('points [10, 40] → min 0, max 40', () => {
    const s = yScale([10, 40], 180, 6);
    expect(s.min).toBe(0);
    expect(s.max).toBe(40);
  });
  it('all-zero points → yOf is finite', () => {
    expect(Number.isFinite(yScale([0, 0], 180, 6).yOf(0))).toBe(true);
  });
});

describe('gameX / gameIndexAtX', () => {
  it('games 4, width 200: gameX(0)=50, gameX(3)=200', () => {
    expect(gameX(0, 200, 4)).toBe(50);
    expect(gameX(3, 200, 4)).toBe(200);
  });
  it('x=0 → 0, x=74 → 0, x=76 → 1, x=200 → 3, x=-30 → 0, x=999 → 3', () => {
    const at = (x: number) => gameIndexAtX(x, 200, 4);
    expect(at(0)).toBe(0);
    expect(at(74)).toBe(0);
    expect(at(76)).toBe(1);
    expect(at(200)).toBe(3);
    expect(at(-30)).toBe(0);
    expect(at(999)).toBe(3);
  });
  it('games 1: any x → 0', () => {
    expect(gameIndexAtX(0, 200, 1)).toBe(0);
    expect(gameIndexAtX(150, 200, 1)).toBe(0);
    expect(gameIndexAtX(-5, 200, 1)).toBe(0);
  });
});

describe('windowSpanCaption', () => {
  it('multi-month window -> "Mar 2025 – Nov 2026"', () => {
    expect(windowSpanCaption([row(1, new Date(2025, 2, 5)), row(2, new Date(2026, 10, 9))])).toBe('Mar 2025 – Nov 2026');
  });
  it('same month and year -> one month', () => {
    expect(windowSpanCaption([row(1, new Date(2026, 10, 2)), row(2, new Date(2026, 10, 20))])).toBe('Nov 2026');
  });
  it('same month, different years -> both ends', () => {
    expect(windowSpanCaption([row(1, new Date(2025, 10, 2)), row(2, new Date(2026, 10, 20))])).toBe('Nov 2025 – Nov 2026');
  });
  it('one game -> its short date', () => {
    expect(windowSpanCaption([row(1, new Date(2026, 10, 2))])).toBe('Nov 2, 2026');
  });
  it('empty -> ""', () => {
    expect(windowSpanCaption([])).toBe('');
  });
});

describe('windowSpanSpoken', () => {
  it('is empty for no rows', () => {
    expect(windowSpanSpoken([])).toBe('');
  });
  it('one row reads its short date', () => {
    expect(windowSpanSpoken([row(1, new Date(2026, 10, 2))])).toBe('Nov 2, 2026');
  });
  it('collapses a single month', () => {
    expect(windowSpanSpoken([row(1, new Date(2026, 10, 2)), row(2, new Date(2026, 10, 20))])).toBe('Nov 2026');
  });
  it('spans months with from/to', () => {
    expect(windowSpanSpoken([row(1, new Date(2025, 2, 5)), row(2, new Date(2026, 10, 9))])).toBe(
      'from Mar 2025 to Nov 2026',
    );
  });
});

describe('samplePoints', () => {
  it('is a 12-point wave from 0 whose last point is the positive max', () => {
    const p = samplePoints(true);
    expect(p).toHaveLength(12);
    expect(p[0]).toBe(0);
    expect(p[11]).toBe(Math.max(...p));
    expect(p[11]).toBeGreaterThan(0);
  });
  it('falling is the negated shape', () => {
    expect(samplePoints(false)).toEqual(samplePoints(true).map((v) => -v));
  });
});
