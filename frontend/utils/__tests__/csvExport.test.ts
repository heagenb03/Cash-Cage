import type { SavedPlayer } from '@/services/savedPlayersService';
import type { Game, Player, Transaction } from '@/types/game';
import {
  buildGamesCsv,
  completedGames,
  CSV_HEADER,
  csvFileName,
  csvText,
} from '@/utils/csvExport';

const tx = (
  id: string,
  playerId: string,
  type: 'buyin' | 'cashout',
  amount: number,
): Transaction => ({ id, playerId, type, amount, timestamp: new Date(2026, 0, 1) });

function makeGame(over: Partial<Game> & { id: string }): Game {
  return {
    name: 'G',
    date: new Date(2026, 0, 5, 12),
    status: 'completed',
    players: [],
    transactions: [],
    createdAt: new Date(2026, 0, 5, 12),
    ...over,
  } as Game;
}

const p = (id: string, name: string, extra: Partial<Player> = {}): Player => ({
  id,
  name,
  ...extra,
});

const saved = (id: string, name: string): SavedPlayer => ({ id, name } as SavedPlayer);

const BOM = String.fromCharCode(0xfeff);
const lines = (out: string): string[] => out.split('\r\n');

describe('buildGamesCsv', () => {
  it('starts with BOM and the exact header', () => {
    const out = buildGamesCsv([], [], 'USD');
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.startsWith(BOM + CSV_HEADER + '\r\n')).toBe(true);
    expect(CSV_HEADER).toBe('Date,Game,Currency,Player,Saved player,Buy-ins,Cash-outs,Net');
  });

  it('one row per player per completed game, games oldest first, players in game order', () => {
    const newer = makeGame({
      id: 'b',
      name: 'Newer',
      date: new Date(2026, 2, 1, 12),
      players: [p('p3', 'Cy'), p('p4', 'Di')],
    });
    const older = makeGame({
      id: 'a',
      name: 'Older',
      date: new Date(2026, 1, 1, 12),
      players: [p('p1', 'Al'), p('p2', 'Bo')],
    });
    const out = buildGamesCsv([newer, older], [], 'USD');
    const rows = lines(out).slice(1, -1);
    expect(rows.map((r) => r.split(',').slice(0, 4).join(','))).toEqual([
      '2026-02-01,Older,USD,Al',
      '2026-02-01,Older,USD,Bo',
      '2026-03-01,Newer,USD,Cy',
      '2026-03-01,Newer,USD,Di',
    ]);
    expect(out.endsWith('\r\n')).toBe(true);
  });

  it('active games are left out', () => {
    const g = makeGame({ id: 'x', status: 'active', players: [p('p1', 'Al')] });
    expect(buildGamesCsv([g], [], 'USD')).toBe(BOM + CSV_HEADER + '\r\n');
    expect(completedGames([g])).toEqual([]);
  });

  it('amounts are round2 plain numbers', () => {
    const g = makeGame({
      id: 'g',
      players: [p('p1', 'Al'), p('p2', 'Bo')],
      transactions: [
        tx('t1', 'p1', 'buyin', 0.1),
        tx('t2', 'p2', 'buyin', 1234.5),
        tx('t3', 'p2', 'cashout', 1124.5),
        tx('t4', 'p1', 'cashout', 0.2),
      ],
    });
    const rows = lines(buildGamesCsv([g], [], 'USD')).slice(1, -1);
    // Al: buy-in 0.1, cash-out 0.2, net 0.1
    expect(rows[0].endsWith(',0.1,0.2,0.1')).toBe(true);
    expect(rows[1].endsWith(',1234.5,1124.5,-110')).toBe(true);
    expect(rows[1]).not.toContain("'");
    expect(rows[1]).not.toContain('"');
  });

  it('round2 collapses float noise (0.1 + 0.2 buy-in total gives 0.3)', () => {
    const g = makeGame({
      id: 'g',
      players: [p('p1', 'Al')],
      transactions: [tx('t1', 'p1', 'buyin', 0.1), tx('t2', 'p1', 'buyin', 0.2)],
    });
    const row = lines(buildGamesCsv([g], [], 'USD'))[1];
    expect(row.split(',').slice(-3)[0]).toBe('0.3');
  });

  it("currency: stamped game keeps its own; missing or '' gets the account currency", () => {
    const mk = (id: string, currency?: string) =>
      makeGame({
        id,
        currency,
        date: new Date(2026, 0, Number(id), 12),
        players: [p('p1', 'Al')],
      });
    const rows = lines(buildGamesCsv([mk('1', 'EUR'), mk('2'), mk('3', '')], [], 'GBP')).slice(1, -1);
    expect(rows.map((r) => r.split(',')[2])).toEqual(['EUR', 'GBP', 'GBP']);
  });

  it('Saved player: current saved name when linked; blank when unlinked or unmatched', () => {
    const g = makeGame({
      id: 'g',
      players: [
        p('p1', 'dana', { savedPlayerId: 's1' }),
        p('p2', 'Bo'),
        p('p3', 'Cy', { savedPlayerId: 'gone' }),
      ],
    });
    const rows = lines(buildGamesCsv([g], [saved('s1', 'Dana')], 'USD')).slice(1, -1);
    expect(rows.map((r) => r.split(',').slice(3, 5).join(','))).toEqual([
      'dana,Dana',
      'Bo,',
      'Cy,',
    ]);
  });

  it('Date is the local YYYY-MM-DD; an invalid date gives an empty cell', () => {
    const ok = makeGame({ id: 'a', date: new Date(2026, 11, 1, 0, 30), players: [p('p1', 'Al')] });
    const bad = makeGame({
      id: 'b',
      date: new Date('nope'),
      players: [p('p1', 'Al')],
    });
    const rows = lines(buildGamesCsv([ok, bad], [], 'USD')).slice(1, -1);
    const dates = rows.map((r) => r.split(',')[0]).sort();
    expect(dates).toEqual(['', '2026-12-01']);
  });

  it('no payment data in the output', () => {
    const g = makeGame({
      id: 'g',
      players: [p('p1', 'Dana', { methods: { venmo: '@dana-v' } as Player['methods'] })],
    });
    const out = buildGamesCsv([g], [], 'USD');
    expect(out).not.toContain('dana-v');
    expect(out).not.toContain('venmo');
  });

  it('empty input gives BOM + header only', () => {
    expect(buildGamesCsv([], [], 'USD')).toBe(BOM + CSV_HEADER + '\r\n');
  });

  it('guards and quotes text cells in rows; accented names pass through', () => {
    const g = makeGame({
      id: 'g',
      name: '=evil,1',
      players: [p('p1', 'José')],
    });
    const row = lines(buildGamesCsv([g], [], 'USD'))[1];
    expect(row).toContain(`"'=evil,1"`);
    expect(row).toContain(',José,');
  });
});

describe('csvText', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvText('A, "B"\nC')).toBe('"A, ""B""\nC"');
    expect(csvText('a\rb')).toBe('"a\rb"');
  });

  it('guards formulas', () => {
    expect(csvText('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvText('-x')).toBe("'-x");
    expect(csvText('@x')).toBe("'@x");
    expect(csvText('+x')).toBe("'+x");
    expect(csvText('\tx')).toBe("'\tx");
    expect(csvText('=1,2')).toBe(`"'=1,2"`);
  });

  it('leaves plain and accented text alone', () => {
    expect(csvText('José')).toBe('José');
    expect(csvText('')).toBe('');
  });
});

describe('csvFileName', () => {
  it('uses the local date', () => {
    expect(csvFileName(new Date(2026, 11, 1))).toBe('cashcage-2026-12-01.csv');
  });
});
