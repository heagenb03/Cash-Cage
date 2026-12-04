import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/services/reminderPrefs', () => ({
  ...jest.requireActual('@/services/reminderPrefs'),
  loadReminderState: jest.fn(),
  saveReminderState: jest.fn(),
}));
jest.mock('@/utils/reviewPrompt', () => ({ getLastReviewPromptAt: jest.fn() }));
jest.mock('@/hooks/useReminderSync', () => ({
  // Mirrors the real contract: load -> transform -> save, resolving false when storage fails.
  updateReminderState: jest.fn(async (uid: string, _games: unknown, transform: any) => {
    const prefs = require('@/services/reminderPrefs');
    try {
      await prefs.saveReminderState(uid, transform(await prefs.loadReminderState(uid)));
      return true;
    } catch {
      return false;
    }
  }),
}));

import { useReminderAsk } from '@/hooks/useReminderAsk';
import { updateReminderState } from '@/hooks/useReminderSync';
import {
  DEFAULT_REMINDER_STATE,
  loadReminderState,
  saveReminderState,
  type ReminderState,
} from '@/services/reminderPrefs';
import type { NotifDeps } from '@/services/reminderScheduler';
import type { Game } from '@/types/game';
import { getLastReviewPromptAt } from '@/utils/reviewPrompt';

const mockLastReview = getLastReviewPromptAt as jest.Mock;

const mockLoad = loadReminderState as jest.Mock;
const mockSave = saveReminderState as jest.Mock;
const mockUpdate = updateReminderState as jest.Mock;

const T = { weekday: 6, hour: 18, minute: 0 };
const pending: ReminderState = { ...DEFAULT_REMINDER_STATE, askPending: true };

type Hook = ReturnType<typeof useReminderAsk>;
let latest!: Hook;
function Probe(p: {
  uid: string | null;
  focused: boolean;
  gamesLoaded: boolean;
  deps: Partial<NotifDeps>;
}) {
  latest = useReminderAsk({ ...p, games: [] as Game[] });
  return null;
}

function deps(over: Partial<NotifDeps> = {}): Partial<NotifDeps> {
  return {
    platformOS: 'ios',
    getPermission: jest.fn(async () => 'undetermined' as const),
    requestPermission: jest.fn(async () => 'granted' as const),
    ...over,
  };
}
type P = Parameters<typeof Probe>[0];
const base = (d: Partial<NotifDeps> = deps()): P => ({
  uid: 'u1',
  focused: true,
  gamesLoaded: true,
  deps: d,
});

async function mount(p: P) {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<Probe {...p} />);
  });
  return r;
}
async function rerender(r: TestRenderer.ReactTestRenderer, p: P) {
  await act(async () => {
    r.update(<Probe {...p} />);
  });
}
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockLoad.mockReset().mockResolvedValue(pending);
  mockSave.mockReset().mockResolvedValue(undefined);
  mockUpdate.mockClear();
  mockLastReview.mockReset().mockResolvedValue(null);
});
afterEach(() => jest.useRealTimers());

describe('useReminderAsk', () => {
  it('shows when pending and undetermined', async () => {
    await mount(base());
    expect(latest.visible).toBe(false);
    expect(latest.blocking).toBe(true);
    await advance(499);
    expect(latest.visible).toBe(false);
    await advance(1);
    expect(latest.visible).toBe(true);
    expect(latest.blocking).toBe(true);
  });

  it('hidden on android and never blocks', async () => {
    await mount(base(deps({ platformOS: 'android' })));
    expect(latest.blocking).toBe(false);
    await advance(2000);
    expect(latest.visible).toBe(false);
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('hidden and not blocking with no uid', async () => {
    await mount({ ...base(), uid: null });
    await advance(2000);
    expect(latest.visible).toBe(false);
    expect(latest.blocking).toBe(false);
  });

  it.each(['granted', 'denied'] as const)('hidden when permission is %s', async (perm) => {
    await mount(base(deps({ getPermission: jest.fn(async () => perm) })));
    await advance(2000);
    expect(latest.visible).toBe(false);
    expect(latest.blocking).toBe(false);
  });

  it('hidden when nothing is pending', async () => {
    mockLoad.mockResolvedValue(DEFAULT_REMINDER_STATE);
    await mount(base());
    await advance(2000);
    expect(latest.visible).toBe(false);
    expect(latest.blocking).toBe(false);
  });

  it('waits for games to load', async () => {
    const r = await mount({ ...base(), gamesLoaded: false });
    await advance(2000);
    expect(latest.visible).toBe(false);
    await rerender(r, base());
    await advance(500);
    expect(latest.visible).toBe(true);
  });

  it('never shows if Home lost focus before 500 ms', async () => {
    const d = deps();
    const r = await mount(base(d));
    await advance(300);
    await rerender(r, { ...base(d), focused: false });
    await advance(2000);
    expect(latest.visible).toBe(false);
  });

  it('starts unfocused, then focuses: shows 500 ms after the focus and is still blocking meanwhile', async () => {
    const d = deps();
    const r = await mount({ ...base(d), focused: false });
    await advance(2000);
    expect(latest.visible).toBe(false);
    expect(latest.blocking).toBe(true);
    expect(mockLoad).not.toHaveBeenCalled();
    await rerender(r, base(d));
    await advance(499);
    expect(latest.visible).toBe(false);
    await advance(1);
    expect(latest.visible).toBe(true);
  });

  it('re-evaluates when Home regains focus', async () => {
    mockLoad.mockResolvedValue(DEFAULT_REMINDER_STATE);
    const d = deps();
    const r = await mount(base(d));
    await advance(1000);
    expect(latest.visible).toBe(false);
    await rerender(r, { ...base(d), focused: false });
    mockLoad.mockResolvedValue(pending);
    await rerender(r, base(d));
    await advance(500);
    expect(latest.visible).toBe(true);
  });

  it('accept saves every picked day', async () => {
    await mount(base());
    await advance(500);
    const sat = { weekday: 7, hour: 18, minute: 0 };
    await act(async () => {
      await latest.accept([T, sat]);
    });
    expect((mockSave.mock.calls[0][1] as ReminderState).reminderTimes).toEqual([T, sat]);
  });

  it('accept granted: reminder on, nudge on, offer closed, through the serialized update', async () => {
    await mount(base());
    await advance(500);
    await act(async () => {
      await latest.accept([T]);
    });
    const saved = mockSave.mock.calls[0][1] as ReminderState;
    expect(saved).toMatchObject({
      notificationsOn: true,
      weeklyOn: true,
      checkInOptOut: false,
      reminderTimes: [T],
      offerClosed: true,
      askPending: false,
      offersMade: 1,
    });
    expect(latest.visible).toBe(false);
    expect(latest.blocking).toBe(false);
    expect(mockUpdate).toHaveBeenCalledWith('u1', [], expect.any(Function), expect.objectContaining({ deps: expect.anything() }));
  });

  it('accept denied: offer closed, reminders stay off', async () => {
    await mount(base(deps({ requestPermission: jest.fn(async () => 'denied' as const) })));
    await advance(500);
    await act(async () => {
      await latest.accept([T]);
    });
    const saved = mockSave.mock.calls[0][1] as ReminderState;
    expect(saved).toMatchObject({ notificationsOn: false, weeklyOn: false, offerClosed: true, askPending: false });
    expect(latest.visible).toBe(false);
  });

  it('notNow: offersMade 1, hidden', async () => {
    await mount(base());
    await advance(500);
    await act(async () => {
      await latest.notNow();
    });
    const saved = mockSave.mock.calls[0][1] as ReminderState;
    expect(saved).toMatchObject({ offersMade: 1, askPending: false, offerClosed: false });
    expect(latest.visible).toBe(false);
    expect(latest.blocking).toBe(false);
  });

  it('a storage failure does not leave the sheet visible', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await mount(base());
    await advance(500);
    mockSave.mockRejectedValue(new Error('disk'));
    await act(async () => {
      await latest.notNow();
    });
    expect(latest.visible).toBe(false);
    warn.mockRestore();
  });

  it('tookOpen is true while pending or visible, false after the answer', async () => {
    await mount(base());
    await advance(300);
    expect(latest.tookOpen).toBe(true);
    await advance(200);
    expect(latest.tookOpen).toBe(true);
    await act(async () => {
      await latest.notNow();
    });
    expect(latest.tookOpen).toBe(false);
  });

  it('a thrown permission request saves nothing and hides the sheet', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await mount(base(deps({ requestPermission: jest.fn(async () => { throw new Error('x'); }) })));
    await advance(500);
    await act(async () => {
      await latest.accept([T]);
    });
    expect(mockSave).not.toHaveBeenCalled();
    expect(latest.visible).toBe(false);
    warn.mockRestore();
  });

  it.each(['accept', 'notNow'] as const)(
    '%s hides the sheet before the chained update finishes',
    async (which) => {
      await mount(base());
      await advance(500);
      expect(latest.visible).toBe(true);
      let release!: () => void;
      mockUpdate.mockImplementationOnce(() => new Promise<boolean>((res) => (release = () => res(true))));
      let done!: Promise<void>;
      await act(async () => {
        done = which === 'accept' ? latest.accept([T]) : latest.notNow();
        await Promise.resolve();
      });
      await act(async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
      expect(latest.visible).toBe(false);
      await act(async () => {
        release();
        await done;
      });
    },
  );

  it('review prompt 2 min ago: no sheet, askPending untouched, not blocking', async () => {
    mockLastReview.mockResolvedValue(Date.now() - 2 * 60_000);
    await mount(base());
    await advance(2000);
    expect(latest.visible).toBe(false);
    expect(latest.blocking).toBe(false);
    expect(latest.tookOpen).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('review prompt 11 min ago: the sheet shows', async () => {
    mockLastReview.mockResolvedValue(Date.now() - 11 * 60_000);
    await mount(base());
    await advance(500);
    expect(latest.visible).toBe(true);
  });

  it('an early-hidden sheet does not re-show on a focus change during the chained save', async () => {
    const d = deps();
    const r = await mount(base(d));
    await advance(500);
    expect(latest.visible).toBe(true);
    let release!: () => void;
    mockUpdate.mockImplementationOnce(() => new Promise<boolean>((res) => (release = () => res(true))));
    let done!: Promise<void>;
    await act(async () => {
      done = latest.notNow();
      await Promise.resolve();
    });
    expect(latest.visible).toBe(false);
    await rerender(r, { ...base(d), focused: false });
    await rerender(r, base(d));
    await advance(2000);
    expect(latest.visible).toBe(false);
    await act(async () => {
      release();
      await done;
    });
  });
});
