import type { Game } from '@/types/game';
import {
  NEWEST_FEATURE_LINE,
  NUDGE_DELAYS_DAYS,
  nudgeBody,
  formatReminderSummary,
  latestCompletionMs,
  nudgeFireDates,
  normalizeReminderTimes,
  reminderBody,
  setReminderHour,
  suggestReminderTime,
  toggleReminderDay,
} from '../reminderSchedule';

function game(createdAt: Date, status: 'active' | 'completed' = 'completed'): Game {
  return { id: String(createdAt.getTime()), status, createdAt } as unknown as Game;
}

describe('suggestReminderTime', () => {
  it('one game gives its weekday', () => {
    expect(suggestReminderTime([game(new Date(2026, 10, 3, 20, 0))])).toEqual({
      weekday: 3,
      hour: 18,
      minute: 0,
    });
  });

  it('picks the most common weekday', () => {
    const games = [
      game(new Date(2026, 10, 6, 20, 0)),
      game(new Date(2026, 10, 13, 20, 0)),
      game(new Date(2026, 10, 10, 20, 0)),
    ];
    expect(suggestReminderTime(games).weekday).toBe(6);
  });

  it('breaks a tie with the most recent game', () => {
    const games = [game(new Date(2026, 10, 2, 20, 0)), game(new Date(2026, 10, 5, 20, 0))];
    expect(suggestReminderTime(games).weekday).toBe(5);
  });

  it('only counts the last 8 games', () => {
    const games: Game[] = [];
    for (let i = 0; i < 9; i++) games.push(game(new Date(2026, 8, 5 + 7 * i, 20, 0)));
    for (let i = 0; i < 8; i++) games.push(game(new Date(2026, 10, 4 + 7 * i, 20, 0)));
    expect(suggestReminderTime(games).weekday).toBe(4);
  });

  it('uses median start minus 2h, floored and clamped', () => {
    const t = (h: number, m: number, d: number) => game(new Date(2026, 10, d, h, m));
    expect(suggestReminderTime([t(19, 30, 6), t(20, 0, 13), t(20, 45, 20)]).hour).toBe(18);
    expect(suggestReminderTime([t(9, 30, 6)]).hour).toBe(9);
    expect(suggestReminderTime([t(23, 59, 6)]).hour).toBe(21);
  });

  it('ignores active games and invalid dates, defaulting to Friday 6 PM', () => {
    const games = [game(new Date(2026, 10, 3, 20, 0), 'active'), game(new Date(NaN))];
    expect(suggestReminderTime(games)).toEqual({ weekday: 6, hour: 18, minute: 0 });
    expect(suggestReminderTime([])).toEqual({ weekday: 6, hour: 18, minute: 0 });
  });

  describe('uses local time', () => {
    // Node fixes its zone at startup, so the test adapts to the machine zone. West of UTC a
    // late-evening local time is already the next day in UTC; east of UTC an early-morning
    // local time is still the previous day in UTC. At offset 0 local and UTC always agree.
    const offset = new Date(2026, 10, 7, 12, 0).getTimezoneOffset();
    (offset === 0 ? it.skip : it)('takes the weekday in the machine zone, not UTC', () => {
      const d = offset > 0 ? new Date(2026, 10, 7, 23, 30) : new Date(2026, 10, 7, 0, 30);
      expect(d.getDay()).not.toBe(d.getUTCDay());
      expect(suggestReminderTime([game(d)]).weekday).toBe(d.getDay() + 1);
    });
  });
});

describe('nudgeFireDates', () => {
  const T = new Date(2026, 10, 3, 12, 0).getTime();
  const now = new Date(2026, 10, 4, 12, 0).getTime();

  it('exposes the 2, 4 and 8 week delays', () => {
    expect([...NUDGE_DELAYS_DAYS]).toEqual([14, 28, 56]);
  });

  it('fires 14, 28 and 56 days later at 18:00 local by default', () => {
    const r = nudgeFireDates(T, false, null, now);
    expect(r.map((x) => x.delayDays)).toEqual([14, 28, 56]);
    expect(r.map((x) => x.date.getTime())).toEqual([
      new Date(2026, 10, 17, 18, 0).getTime(),
      new Date(2026, 11, 1, 18, 0).getTime(),
      new Date(2026, 11, 29, 18, 0).getTime(),
    ]);
  });

  it('uses the reminder time when set', () => {
    const r = nudgeFireDates(T, false, { weekday: 6, hour: 17, minute: 15 }, now);
    expect(r.map((x) => x.date.getTime())).toEqual([
      new Date(2026, 10, 17, 17, 15).getTime(),
      new Date(2026, 11, 1, 17, 15).getTime(),
      new Date(2026, 11, 29, 17, 15).getTime(),
    ]);
  });

  it('drops dates already past', () => {
    const later = new Date(2026, 11, 3, 12, 0).getTime();
    const r = nudgeFireDates(T, false, null, later);
    expect(r.map((x) => x.delayDays)).toEqual([56]);
  });

  it('returns nothing after the 56 day mark', () => {
    expect(nudgeFireDates(T, false, null, new Date(2026, 11, 30).getTime())).toEqual([]);
  });

  it('returns nothing when reminder is on or the last completion is missing or invalid', () => {
    expect(nudgeFireDates(T, true, null, now)).toEqual([]);
    expect(nudgeFireDates(null, false, null, now)).toEqual([]);
    expect(nudgeFireDates(NaN, false, null, now)).toEqual([]);
  });
});

describe('copy', () => {
  it('reminderBody mentions the count when 2 or more', () => {
    for (let v = 0; v < 3; v++) expect(reminderBody(6, v).body).toContain('6 regulars');
  });

  it('reminderBody has no digits for fewer than 2', () => {
    for (let v = 0; v < 3; v++) expect(reminderBody(1, v).body).not.toMatch(/\d/);
  });

  it('variants differ and wrap', () => {
    const bodies = [0, 1, 2].map((v) => reminderBody(6, v).body);
    expect(new Set(bodies).size).toBe(3);
    expect(reminderBody(6, 3).body).toBe(bodies[0]);
  });

  it('nudgeBody names the span and ends with the newest feature line', () => {
    for (const d of [14, 28, 56]) {
      const r = nudgeBody(d);
      expect(r.title).toBe('Been a while');
      expect(r.body.endsWith(NEWEST_FEATURE_LINE)).toBe(true);
    }
    expect(nudgeBody(14).body).toBe(`It's been 2 weeks since your last game. ${NEWEST_FEATURE_LINE}`);
    expect(nudgeBody(28).body).toBe(`It's been 4 weeks since your last game. ${NEWEST_FEATURE_LINE}`);
    expect(nudgeBody(56).body).toBe(`It's been 2 months since your last game. ${NEWEST_FEATURE_LINE}`);
    expect(nudgeBody(7).body).toBe(`It's been a few weeks since your last game. ${NEWEST_FEATURE_LINE}`);
  });
});

describe('reminder day helpers', () => {
  const fri = { weekday: 6, hour: 18, minute: 0 };
  const sat = { weekday: 7, hour: 18, minute: 0 };
  it('normalizes', () => {
    expect(normalizeReminderTimes([sat, { weekday: 9, hour: 1, minute: 0 }, fri, { ...fri, hour: 3 }, 'x']))
      .toEqual([fri, sat]);
    expect(normalizeReminderTimes(null)).toEqual([]);
  });
  it('toggleReminderDay adds at the shared hour and keeps order', () => {
    expect(toggleReminderDay([sat], 6, 9)).toEqual([fri, sat]);
    expect(toggleReminderDay([], 6, 9)).toEqual([{ weekday: 6, hour: 9, minute: 0 }]);
  });
  it('toggleReminderDay refuses to remove the last day', () => {
    const one = [fri];
    expect(toggleReminderDay(one, 6, 9)).toBe(one);
    expect(toggleReminderDay([fri, sat], 6, 9)).toEqual([sat]);
  });
  it('setReminderHour moves every entry', () => {
    expect(setReminderHour([fri, sat], 20)).toEqual([{ ...fri, hour: 20 }, { ...sat, hour: 20 }]);
  });
  it('formats the summary', () => {
    expect(formatReminderSummary([fri])).toBe('Fridays at 6:00 PM');
    expect(formatReminderSummary([fri, sat])).toBe('Fri, Sat · 6:00 PM');
    expect(formatReminderSummary([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, hour: 18, minute: 0 }))))
      .toBe('Every day · 6:00 PM');
    expect(formatReminderSummary([])).toBe('');
  });
});

describe('latestCompletionMs (2.2)', () => {
  const at = (iso: string) => new Date(iso);
  function played(createdAt: string, extra: Partial<Game> = {}): Game {
    return { id: createdAt, status: 'completed', createdAt: at(createdAt), players: [], transactions: [], ...extra } as unknown as Game;
  }

  it('uses the last buy-in or cash-out, not when the game was created', () => {
    const g = played('2026-12-05T20:00:00Z', {
      transactions: [
        { id: 't1', playerId: 'p', type: 'buyin', amount: 20, timestamp: at('2026-12-05T20:05:00Z') },
        { id: 't2', playerId: 'p', type: 'cashout', amount: 30, timestamp: at('2026-12-06T01:30:00Z') },
      ],
    } as Partial<Game>);
    expect(latestCompletionMs([g])).toBe(at('2026-12-06T01:30:00Z').getTime());
  });

  it('counts a player marked done after the last transaction', () => {
    const g = played('2026-12-05T20:00:00Z', {
      players: [{ id: 'p', name: 'A', completedAt: at('2026-12-06T02:00:00Z') }],
    } as Partial<Game>);
    expect(latestCompletionMs([g])).toBe(at('2026-12-06T02:00:00Z').getTime());
  });

  it('falls back to createdAt for a game with no activity', () => {
    expect(latestCompletionMs([played('2026-12-05T20:00:00Z')])).toBe(at('2026-12-05T20:00:00Z').getTime());
  });

  it('ignores an invalid timestamp', () => {
    const g = played('2026-12-05T20:00:00Z', {
      transactions: [{ id: 't', playerId: 'p', type: 'buyin', amount: 5, timestamp: 'not a date' }],
    } as unknown as Partial<Game>);
    expect(latestCompletionMs([g])).toBe(at('2026-12-05T20:00:00Z').getTime());
  });

  it('reads ISO strings left by storage', () => {
    const g = played('2026-12-05T20:00:00Z', {
      transactions: [{ id: 't', playerId: 'p', type: 'cashout', amount: 5, timestamp: '2026-12-06T00:10:00Z' }],
    } as unknown as Partial<Game>);
    expect(latestCompletionMs([g])).toBe(at('2026-12-06T00:10:00Z').getTime());
  });
});
