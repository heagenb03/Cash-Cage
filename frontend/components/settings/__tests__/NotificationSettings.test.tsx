import React from 'react';
import { Linking, Switch, TouchableOpacity } from 'react-native';
import TestRenderer, { act, ReactTestInstance } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-router', () => {
  const R = require('react');
  return { useFocusEffect: (cb: () => void) => R.useEffect(cb, [cb]) };
});
jest.mock('@/hooks/useReminderSync', () => ({ updateReminderState: jest.fn() }));
jest.mock('@/services/reminderPrefs', () => ({ loadReminderState: jest.fn() }));

import NotificationSettings from '@/components/settings/NotificationSettings';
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

  it('reminder on (granted) saves weeklyOn with the suggested time', async () => {
    const r = await render(makeDeps());
    const sw = r.root.findAllByType(Switch)[0];
    await act(async () => {
      sw.props.onValueChange(true);
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(stored.weeklyOn).toBe(true);
    expect(stored.notificationsOn).toBe(true);
    expect(stored.reminderTimes).toHaveLength(1);
  });

  it('undetermined: requests permission first; denied keeps it off and shows the row', async () => {
    const deps = makeDeps({
      getPermission: jest.fn().mockResolvedValue('undetermined'),
      requestPermission: jest.fn().mockResolvedValue('denied'),
    });
    const r = await render(deps);
    await act(async () => {
      r.root.findAllByType(Switch)[0].props.onValueChange(true);
    });
    expect(deps.requestPermission).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    expect(texts(r.root)).toContain('Turn on in iOS Settings');
  });

  it('undetermined then granted applies the change', async () => {
    const deps = makeDeps({ getPermission: jest.fn().mockResolvedValue('undetermined') });
    const r = await render(deps);
    await act(async () => {
      r.root.findAllByType(Switch)[1].props.onValueChange(true);
    });
    expect(deps.requestPermission).toHaveBeenCalled();
    expect(stored.checkInOptOut).toBe(false);
    expect(stored.notificationsOn).toBe(true);
  });

  it('denied: switches off and disabled, stored values kept, row opens iOS settings', async () => {
    stored = { ...stored, notificationsOn: true, weeklyOn: true, checkInOptOut: false };
    const open = jest.fn().mockResolvedValue(undefined);
    (Linking as any).openSettings = open; // react-native-web has no openSettings
    const r = await render(makeDeps({ getPermission: jest.fn().mockResolvedValue('denied') }));
    const switches = r.root.findAllByType(Switch);
    switches.forEach((s) => {
      expect(s.props.value).toBe(false);
      expect(s.props.disabled).toBe(true);
    });
    expect(stored.weeklyOn).toBe(true);
    const row = r.root
      .findAllByType(TouchableOpacity)
      .find((t) => t.findAllByType(Text).some((x) => x.props.children === 'Turn on in iOS Settings'))!;
    act(() => row.props.onPress());
    expect(open).toHaveBeenCalled();
  });

  it('changing the time saves it through updateReminderState', async () => {
    stored = { ...stored, notificationsOn: true, weeklyOn: true, reminderTimes: [{ weekday: 6, hour: 18, minute: 0 }] };
    const r = await render(makeDeps());
    expect(texts(r.root)).toContain('Fridays at 6:00 PM');
    const row = r.root
      .findAllByType(TouchableOpacity)
      .find((t) => t.findAllByType(Text).some((x) => x.props.children === 'Day and time'))!;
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
      .find((t) => t.findAllByType(Text).some((x) => x.props.children === 'Day and time'))!;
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
