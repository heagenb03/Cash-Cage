import { DEFAULT_REMINDER_STATE, ReminderState } from '@/services/reminderPrefs';
import {
  NotifDeps,
  cancelAllReminders,
  defaultNotifDeps,
  rebuildReminders,
} from '@/services/reminderScheduler';
import { nudgeBody, nudgeFireDates, reminderBody } from '@/utils/reminderSchedule';

jest.mock('expo-notifications', () => ({}));

const NOW = new Date(2026, 11, 3, 12, 0).getTime();
const TIME = { weekday: 6, hour: 18, minute: 30 };

function makeDeps(
  over: Partial<NotifDeps> = {},
): { deps: NotifDeps; calls: string[] } {
  const calls: string[] = [];
  const deps: NotifDeps = {
    platformOS: 'ios',
    getPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    cancelAll: async () => {
      calls.push('cancelAll');
    },
    scheduleWeekly: async () => {
      calls.push('scheduleWeekly');
    },
    scheduleAt: async () => {
      calls.push('scheduleAt');
    },
    ...over,
  };
  return { deps, calls };
}

const state = (over: Partial<ReminderState>): ReminderState => ({
  ...DEFAULT_REMINDER_STATE,
  ...over,
});

const input = (s: ReminderState, count = 3) => ({
  uid: 'u1',
  state: s,
  savedPlayerCount: count,
  now: NOW,
});

describe('rebuildReminders', () => {
  it('cancels first', async () => {
    const { deps, calls } = makeDeps();
    await rebuildReminders(input(state({ notificationsOn: true, weeklyOn: true, reminderTimes: [TIME] })), deps);
    expect(calls[0]).toBe('cancelAll');
  });

  it.each(['denied', 'undetermined'] as const)(
    'schedules nothing when permission is %s',
    async (p) => {
      const { deps, calls } = makeDeps({ getPermission: async () => p });
      await rebuildReminders(input(state({ notificationsOn: true, weeklyOn: true, reminderTimes: [TIME] })), deps);
      expect(calls).toEqual(['cancelAll']);
    },
  );

  it('schedules weekly when reminder on', async () => {
    const weekly = jest.fn(async () => {});
    const at = jest.fn(async () => {});
    const s = state({ notificationsOn: true, weeklyOn: true, reminderTimes: [TIME], variant: 2 });
    const { deps } = makeDeps({ scheduleWeekly: weekly, scheduleAt: at });
    await rebuildReminders(input(s, 4), deps);
    expect(weekly).toHaveBeenCalledWith(TIME, reminderBody(4, 2));
    expect(at).not.toHaveBeenCalled();
  });

  it('schedules the three check-ins when reminder is off', async () => {
    const last = new Date(2026, 11, 2, 22, 0).getTime();
    const s = state({ notificationsOn: true, lastCompletionAt: last });
    const expected = nudgeFireDates(last, false, null, NOW);
    expect(expected).toHaveLength(3);
    const at = jest.fn(async (_d: Date, _c: unknown) => {});
    const { deps } = makeDeps({ scheduleAt: at });
    await rebuildReminders(input(s), deps);
    expect(at).toHaveBeenCalledTimes(3);
    expected.forEach((e, i) => {
      expect(at).toHaveBeenNthCalledWith(i + 1, e.date, nudgeBody(e.delayDays));
    });
  });

  it('still schedules the other check-ins when one fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const last = new Date(2026, 11, 2, 22, 0).getTime();
    const s = state({ notificationsOn: true, lastCompletionAt: last });
    const at = jest
      .fn(async (_d: Date, _c: unknown) => {})
      .mockRejectedValueOnce(new Error('boom'));
    const { deps } = makeDeps({ scheduleAt: at });
    await rebuildReminders(input(s), deps);
    expect(at).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it('schedules nothing when the nudge date is past', async () => {
    const s = state({ notificationsOn: true, lastCompletionAt: new Date(2020, 0, 1).getTime() });
    const { deps, calls } = makeDeps();
    await rebuildReminders(input(s), deps);
    expect(calls).toEqual(['cancelAll']);
  });

  it('schedules nothing when the check-in is opted out', async () => {
    const s = state({ notificationsOn: true, checkInOptOut: true, lastCompletionAt: new Date(2026, 11, 2).getTime() });
    const { deps, calls } = makeDeps();
    await rebuildReminders(input(s), deps);
    expect(calls).toEqual(['cancelAll']);
  });

  it('schedules one weekly trigger per day', async () => {
    const fri = { weekday: 6, hour: 19, minute: 0 };
    const sat = { weekday: 7, hour: 19, minute: 0 };
    const weekly = jest.fn(async (_t: unknown, _c: unknown) => {});
    const at = jest.fn(async () => {});
    const { deps } = makeDeps({ scheduleWeekly: weekly, scheduleAt: at });
    await rebuildReminders(
      input(state({ notificationsOn: true, weeklyOn: true, reminderTimes: [fri, sat] })),
      deps,
    );
    expect(weekly).toHaveBeenCalledTimes(2);
    expect(weekly.mock.calls[0][0]).toEqual(fri);
    expect(weekly.mock.calls[1][0]).toEqual(sat);
    expect(at).not.toHaveBeenCalled();
  });

  it('keeps scheduling the other days when one day fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const thu = { weekday: 5, hour: 19, minute: 0 };
    const fri = { weekday: 6, hour: 19, minute: 0 };
    const weekly = jest
      .fn(async (_t: unknown, _c: unknown) => {})
      .mockRejectedValueOnce(new Error('boom'));
    const { deps } = makeDeps({ scheduleWeekly: weekly });
    await rebuildReminders(
      input(state({ notificationsOn: true, weeklyOn: true, reminderTimes: [thu, fri] })),
      deps,
    );
    expect(weekly).toHaveBeenCalledTimes(2);
    expect(weekly.mock.calls[1][0]).toEqual(fri);
    warn.mockRestore();
  });

  it('master off schedules nothing', async () => {
    const weekly = jest.fn(async () => {});
    const at = jest.fn(async () => {});
    const { deps } = makeDeps({ scheduleWeekly: weekly, scheduleAt: at });
    await rebuildReminders(
      input(state({
        notificationsOn: false, weeklyOn: true, reminderTimes: [TIME],
        lastCompletionAt: new Date(2026, 11, 2).getTime(),
      })),
      deps,
    );
    expect(weekly).not.toHaveBeenCalled();
    expect(at).not.toHaveBeenCalled();
  });

  it('check-in respects the opt-out', async () => {
    const last = new Date(2026, 11, 2, 22, 0).getTime();
    const at = jest.fn(async () => {});
    const { deps } = makeDeps({ scheduleAt: at });
    await rebuildReminders(input(state({ notificationsOn: true, lastCompletionAt: last })), deps);
    expect(at).toHaveBeenCalledTimes(3);
    at.mockClear();
    await rebuildReminders(
      input(state({ notificationsOn: true, checkInOptOut: true, lastCompletionAt: last })),
      deps,
    );
    expect(at).not.toHaveBeenCalled();
  });

  it('does only cancelAll on android', async () => {
    const { deps, calls } = makeDeps({ platformOS: 'android' });
    await rebuildReminders(input(state({ notificationsOn: true, weeklyOn: true, reminderTimes: [TIME] })), deps);
    expect(calls).toEqual(['cancelAll']);
  });

  it('never throws and still cancels first when a dep fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { deps, calls } = makeDeps({
      scheduleWeekly: async () => {
        throw new Error('boom');
      },
    });
    await expect(
      rebuildReminders(input(state({ notificationsOn: true, weeklyOn: true, reminderTimes: [TIME] })), deps),
    ).resolves.toBeUndefined();
    expect(calls[0]).toBe('cancelAll');
    warn.mockRestore();
  });

  it('never throws when cancelAll fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { deps } = makeDeps({
      cancelAll: async () => {
        throw new Error('boom');
      },
    });
    await expect(rebuildReminders(input(state({})), deps)).resolves.toBeUndefined();
    warn.mockRestore();
  });
});

describe('cancelAllReminders / defaultNotifDeps', () => {
  it('cancels via deps', async () => {
    const { deps, calls } = makeDeps();
    await cancelAllReminders(deps);
    expect(calls).toEqual(['cancelAll']);
  });

  it('constructs under an inert expo-notifications mock', () => {
    const d = defaultNotifDeps();
    expect(typeof d.getPermission).toBe('function');
    expect(typeof d.platformOS).toBe('string');
  });
});

describe('dev scheduled log', () => {
  it('logs the scheduled items after a rebuild and after a cancel', async () => {
    const logScheduled = jest.fn(async () => {});
    const { deps } = makeDeps({ logScheduled });
    await rebuildReminders(input(state({ notificationsOn: true, weeklyOn: true, reminderTimes: [TIME] })), deps);
    expect(logScheduled).toHaveBeenCalledTimes(1);
    await cancelAllReminders(deps);
    expect(logScheduled).toHaveBeenCalledTimes(2);
  });

  it('a failing logger never breaks a rebuild', async () => {
    const logScheduled = jest.fn(async () => {
      throw new Error('log');
    });
    const { deps, calls } = makeDeps({ logScheduled });
    await expect(
      rebuildReminders(input(state({ notificationsOn: true, weeklyOn: true, reminderTimes: [TIME] })), deps),
    ).resolves.toBeUndefined();
    expect(calls).toContain('scheduleWeekly');
  });

  it('the default logger prints one compact line', async () => {
    const N = require('expo-notifications');
    N.getAllScheduledNotificationsAsync = jest.fn(async () => [
      {
        identifier: 'a1',
        content: { title: 'Game night' },
        trigger: { type: 'weekly', weekday: 6, hour: 18, minute: 0 },
      },
    ]);
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    await defaultNotifDeps().logScheduled!();
    expect(log).toHaveBeenCalledWith('[reminders] scheduled: a1 weekly 6/18:00 "Game night"');
    log.mockRestore();
  });

  it('the default logger reads iOS calendar and time-interval triggers', async () => {
    const N = require('expo-notifications');
    N.getAllScheduledNotificationsAsync = jest.fn(async () => [
      {
        identifier: 'w1',
        content: { title: 'Game night?' },
        trigger: { type: 'calendar', repeats: true, dateComponents: { weekday: 7, hour: 15, minute: 0 } },
      },
      {
        identifier: 'd1',
        content: { title: 'Been a while' },
        trigger: {
          type: 'calendar',
          repeats: false,
          dateComponents: { year: 2026, month: 12, day: 25, hour: 18, minute: 5 },
        },
      },
      {
        identifier: 't1',
        content: { title: 'Been a while' },
        trigger: { type: 'timeInterval', repeats: false, seconds: 90 },
      },
    ]);
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    await defaultNotifDeps().logScheduled!();
    expect(log).toHaveBeenCalledWith(
      '[reminders] scheduled: w1 calendar 7/15:00 "Game night?" | d1 calendar 2026-12-25 18:05 "Been a while" | t1 timeInterval +90s "Been a while"',
    );
    log.mockRestore();
  });
});
