import React from 'react';
import { Switch, TouchableOpacity } from 'react-native';
import TestRenderer, { act, ReactTestInstance } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-router', () => {
  const R = require('react');
  return { useFocusEffect: (cb: () => void) => R.useEffect(cb, [cb]) };
});
jest.mock('@/components/settings/NotificationsBlockedModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/hooks/useReminderSync', () => ({ updateReminderState: jest.fn() }));
jest.mock('@/services/reminderPrefs', () => ({ loadReminderState: jest.fn() }));

import NotificationSettings from '@/components/settings/NotificationSettings';
import NotificationsBlockedModal from '@/components/settings/NotificationsBlockedModal';
import { Text } from '@/components/Themed';
import { updateReminderState } from '@/hooks/useReminderSync';
import { loadReminderState } from '@/services/reminderPrefs';
import type { ReminderState } from '@/services/reminderPrefs';

const update = updateReminderState as jest.Mock;
const load = loadReminderState as jest.Mock;

// reminderPrefs is mocked above, so its DEFAULT_REMINDER_STATE is not available here.
const EMPTY_STATE: ReminderState = {
  notificationsOn: false,
  weeklyOn: false,
  reminderTimes: [],
  checkInOptOut: false,
  lastCompletionAt: null,
  askPending: false,
  offersMade: 0,
  completionsSinceOffer: 0,
  offerClosed: false,
  variant: 0,
};

const CAPTION = "If it's been 2 weeks since your last game, we'll send a reminder with what's new, and again at 4 and 8 weeks.";

const blockedVisible = (root: ReactTestInstance) =>
  root.findAllByType(NotificationsBlockedModal)[0].props.visible === true;

let stored: ReminderState;

async function render(deps: any) {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<NotificationSettings uid="u1" games={[]} deps={deps} />);
  });
  return r;
}

const texts = (root: ReactTestInstance) =>
  root.findAllByType(Text).map((t) => [t.props.children].flat().join(''));

const makeDeps = (over: any = {}) => ({
  platformOS: 'ios',
  getPermission: jest.fn().mockResolvedValue('granted'),
  requestPermission: jest.fn().mockResolvedValue('granted'),
  ...over,
});

beforeEach(() => {
  stored = { ...EMPTY_STATE };
  load.mockImplementation(async () => stored);
  update.mockReset();
  update.mockImplementation(async (_u: string, _g: unknown, tf: (s: ReminderState) => ReminderState) => {
    stored = tf(stored);
    return true;
  });
});

describe('NotificationSettings', () => {
  it('renders nothing off iOS', async () => {
    const r = await render(makeDeps({ platformOS: 'android' }));
    expect(r.toJSON()).toBeNull();
  });

  it('first grant turns on the weekly reminder', async () => {
    const deps = makeDeps({ getPermission: jest.fn().mockResolvedValue('undetermined') });
    const r = await render(deps);
    await act(async () => {
      r.root.findAllByType(Switch)[0].props.onValueChange(true);
    });
    expect(deps.requestPermission).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(stored.notificationsOn).toBe(true);
    expect(stored.weeklyOn).toBe(true);
    expect(stored.reminderTimes).toHaveLength(1);
    expect(stored.checkInOptOut).toBe(false);
  });

  it('denied at the prompt saves nothing and shows no modal', async () => {
    const deps = makeDeps({
      getPermission: jest.fn().mockResolvedValue('undetermined'),
      requestPermission: jest.fn().mockResolvedValue('denied'),
    });
    const r = await render(deps);
    await act(async () => {
      r.root.findAllByType(Switch)[0].props.onValueChange(true);
    });
    expect(update).not.toHaveBeenCalled();
    expect(blockedVisible(r.root)).toBe(false);
  });

  it('a failed permission request saves nothing and leaves the switch off', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const deps = makeDeps({
      getPermission: jest.fn().mockResolvedValue('undetermined'),
      requestPermission: jest.fn().mockRejectedValue(new Error('boom')),
    });
    const r = await render(deps);
    await act(async () => {
      r.root.findAllByType(Switch)[0].props.onValueChange(true);
    });
    expect(update).not.toHaveBeenCalled();
    expect(blockedVisible(r.root)).toBe(false);
    expect(r.root.findAllByType(Switch)[0].props.value).toBe(false);
    warn.mockRestore();
  });

  it('blocked permission opens the modal', async () => {
    const r = await render(makeDeps({ getPermission: jest.fn().mockResolvedValue('denied') }));
    await act(async () => {
      r.root.findAllByType(Switch)[0].props.onValueChange(true);
    });
    expect(blockedVisible(r.root)).toBe(true);
    expect(update).not.toHaveBeenCalled();
    await act(async () => {
      r.root.findAllByType(NotificationsBlockedModal)[0].props.onClose();
    });
    expect(blockedVisible(r.root)).toBe(false);
  });

  it('reads off when permission is denied', async () => {
    stored = { ...stored, notificationsOn: true, weeklyOn: true };
    const r = await render(makeDeps({ getPermission: jest.fn().mockResolvedValue('denied') }));
    const switches = r.root.findAllByType(Switch);
    expect(switches).toHaveLength(1);
    expect(switches[0].props.value).toBe(false);
    expect(texts(r.root)).not.toContain('Turn on in iOS Settings');
    expect(stored.weeklyOn).toBe(true);
  });

  it('granted master on clears the opt-out and keeps weekly off', async () => {
    stored = { ...stored, notificationsOn: false, weeklyOn: false, checkInOptOut: true };
    const r = await render(makeDeps());
    await act(async () => {
      r.root.findAllByType(Switch)[0].props.onValueChange(true);
    });
    expect(stored.notificationsOn).toBe(true);
    expect(stored.checkInOptOut).toBe(false);
    expect(stored.weeklyOn).toBe(false);
  });

  it('master off keeps the days', async () => {
    const times = [
      { weekday: 6, hour: 18, minute: 0 },
      { weekday: 7, hour: 18, minute: 0 },
    ];
    stored = { ...stored, notificationsOn: true, weeklyOn: true, reminderTimes: times };
    const r = await render(makeDeps());
    await act(async () => {
      r.root.findAllByType(Switch)[0].props.onValueChange(false);
    });
    expect(stored.notificationsOn).toBe(false);
    expect(stored.weeklyOn).toBe(true);
    expect(stored.reminderTimes).toEqual(times);
  });

  it('weekly switch on fills an empty list; off keeps the days', async () => {
    stored = { ...stored, notificationsOn: true };
    const r = await render(makeDeps());
    await act(async () => {
      r.root.findAllByType(Switch)[1].props.onValueChange(true);
    });
    expect(stored.weeklyOn).toBe(true);
    expect(stored.reminderTimes).toHaveLength(1);
    await act(async () => {
      r.root.findAllByType(Switch)[1].props.onValueChange(false);
    });
    expect(stored.weeklyOn).toBe(false);
    expect(stored.reminderTimes).toHaveLength(1);
  });

  it('caption shows when the check-in is not opted out', async () => {
    stored = { ...stored, notificationsOn: true, weeklyOn: false, checkInOptOut: false };
    let r = await render(makeDeps());
    expect(texts(r.root)).toContain(CAPTION);
    stored = { ...stored, checkInOptOut: true };
    r = await render(makeDeps());
    expect(texts(r.root)).not.toContain(CAPTION);
    stored = {
      ...stored,
      weeklyOn: true,
      checkInOptOut: false,
      reminderTimes: [
        { weekday: 6, hour: 18, minute: 0 },
        { weekday: 7, hour: 18, minute: 0 },
      ],
    };
    r = await render(makeDeps());
    expect(texts(r.root)).not.toContain(CAPTION);
    expect(texts(r.root)).toContain('Fri, Sat · 6:00 PM');
  });

  it('master off hides the weekly rows', async () => {
    stored = { ...stored, notificationsOn: false, weeklyOn: true };
    const r = await render(makeDeps());
    expect(r.root.findAllByType(Switch)).toHaveLength(1);
    expect(texts(r.root)).not.toContain(CAPTION);
  });

  it('changing the time saves it through updateReminderState', async () => {
    stored = { ...stored, notificationsOn: true, weeklyOn: true, reminderTimes: [{ weekday: 6, hour: 18, minute: 0 }] };
    const r = await render(makeDeps());
    expect(texts(r.root)).toContain('Fridays at 6:00 PM');
    const row = r.root
      .findAllByType(TouchableOpacity)
      .find((t) => t.findAllByType(Text).some((x) => x.props.children === 'Days and time'))!;
    act(() => row.props.onPress());
    const later = r.root.findAll((n) => n.props.accessibilityLabel === 'Later hour' && !!n.props.onPress)[0];
    await act(async () => {
      later.props.onPress();
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(stored.reminderTimes).toEqual([{ weekday: 6, hour: 19, minute: 0 }]);
  });

  it('rapid hour taps keep the optimistic time even when a reload reads stale storage', async () => {
    stored = { ...stored, notificationsOn: true, weeklyOn: true, reminderTimes: [{ weekday: 6, hour: 18, minute: 0 }] };
    const r = await render(makeDeps());
    const row = r.root
      .findAllByType(TouchableOpacity)
      .find((t) => t.findAllByType(Text).some((x) => x.props.children === 'Days and time'))!;
    act(() => row.props.onPress());
    // Saves land late; storage still holds the old time until they do.
    const releases: Array<() => void> = [];
    update.mockImplementation(
      (_u: string, _g: unknown, tf: (s: ReminderState) => ReminderState) =>
        new Promise<boolean>((res) => {
          releases.push(() => {
            stored = tf(stored);
            res(true);
          });
        }),
    );
    const later = () =>
      r.root.findAll((n) => n.props.accessibilityLabel === 'Later hour' && !!n.props.onPress)[0];
    await act(async () => {
      later().props.onPress();
    });
    await act(async () => {
      later().props.onPress();
    });
    expect(texts(r.root)).toContain('Fridays at 8:00 PM');
    await act(async () => {
      releases[0]();
      await Promise.resolve();
    });
    expect(texts(r.root)).toContain('Fridays at 8:00 PM');
    await act(async () => {
      releases[1]();
      await Promise.resolve();
    });
    expect(texts(r.root)).toContain('Fridays at 8:00 PM');
    expect(stored.reminderTimes).toEqual([{ weekday: 6, hour: 20, minute: 0 }]);
  });
});
