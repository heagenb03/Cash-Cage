import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_REMINDER_STATE,
  REMINDER_PREF_KEY,
  ReminderState,
  applyFirstCompletion,
  applyOfferResult,
  loadReminderState,
  saveReminderState,
  shouldShowAsk,
} from '@/services/reminderPrefs';

const T = { weekday: 6, hour: 19, minute: 0 };
const base = (o: Partial<ReminderState> = {}): ReminderState => ({ ...DEFAULT_REMINDER_STATE, ...o });

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('applyFirstCompletion', () => {
  it('sets lastCompletionAt and asks on the first ever completion', () => {
    const s = applyFirstCompletion(base(), 123);
    expect(s.lastCompletionAt).toBe(123);
    expect(s.askPending).toBe(true);
  });
  it('after one offer counts completions and asks at 3', () => {
    let s = base({ offersMade: 1 });
    s = applyFirstCompletion(s, 1);
    expect(s.completionsSinceOffer).toBe(1);
    expect(s.askPending).toBe(false);
    s = applyFirstCompletion(s, 2);
    expect(s.askPending).toBe(false);
    s = applyFirstCompletion(s, 3);
    expect(s.completionsSinceOffer).toBe(3);
    expect(s.askPending).toBe(true);
  });
  it('never asks after two offers or when closed', () => {
    expect(applyFirstCompletion(base({ offersMade: 2 }), 1).askPending).toBe(false);
    expect(applyFirstCompletion(base({ offerClosed: true }), 1).askPending).toBe(false);
    expect(
      applyFirstCompletion(base({ offersMade: 1, offerClosed: true, completionsSinceOffer: 5 }), 1)
        .askPending
    ).toBe(false);
  });
  it('keeps askPending true and does not mutate', () => {
    const s = base({ offersMade: 1, askPending: true });
    const out = applyFirstCompletion(s, 5);
    expect(out.askPending).toBe(true);
    expect(out).not.toBe(s);
    expect(s.lastCompletionAt).toBeNull();
  });
});

describe('applyOfferResult', () => {
  it('accepted', () => {
    const s = applyOfferResult(base({ askPending: true }), 'accepted', [T]);
    expect(s).toMatchObject({
      notificationsOn: true, weeklyOn: true, reminderTimes: [T], checkInOptOut: false,
      askPending: false, offersMade: 1, offerClosed: true,
    });
  });
  it('accepting the offer turns everything on', () => {
    const fri = { weekday: 6, hour: 19, minute: 0 };
    const sat = { weekday: 7, hour: 19, minute: 0 };
    const s = applyOfferResult({ ...DEFAULT_REMINDER_STATE, checkInOptOut: true }, 'accepted', [fri, sat]);
    expect(s).toMatchObject({
      notificationsOn: true, weeklyOn: true, reminderTimes: [fri, sat], checkInOptOut: false,
    });
  });
  it('notNow once, then twice closes', () => {
    const a = applyOfferResult(base({ askPending: true, completionsSinceOffer: 3 }), 'notNow', [T]);
    expect(a).toMatchObject({ askPending: false, offersMade: 1, completionsSinceOffer: 0, offerClosed: false });
    const b = applyOfferResult(a, 'notNow', [T]);
    expect(b).toMatchObject({ offersMade: 2, offerClosed: true });
  });
  it('iosDenied closes and leaves switches off', () => {
    const s = applyOfferResult(base({ askPending: true }), 'iosDenied', [T]);
    expect(s).toMatchObject({ offerClosed: true, askPending: false, notificationsOn: false, weeklyOn: false });
  });
});

describe('shouldShowAsk', () => {
  it('only when pending, open, undetermined', () => {
    expect(shouldShowAsk(base({ askPending: true }), 'undetermined')).toBe(true);
    expect(shouldShowAsk(base({ askPending: true }), 'granted')).toBe(false);
    expect(shouldShowAsk(base({ askPending: true }), 'denied')).toBe(false);
    expect(shouldShowAsk(base({ askPending: true, offerClosed: true }), 'undetermined')).toBe(false);
    expect(shouldShowAsk(base(), 'undetermined')).toBe(false);
  });
});

describe('load/save', () => {
  it('round-trips and isolates uids under cc.reminders:<uid>', async () => {
    const s = base({ notificationsOn: true, weeklyOn: true, reminderTimes: [T], lastCompletionAt: 9, variant: 2 });
    await saveReminderState('a', s);
    expect(await loadReminderState('a')).toEqual(s);
    expect(await loadReminderState('b')).toEqual(DEFAULT_REMINDER_STATE);
    expect(await AsyncStorage.getItem(`${REMINDER_PREF_KEY}:a`)).not.toBeNull();
    expect(REMINDER_PREF_KEY).toBe('cc.reminders');
  });
  it('corrupt or non-object JSON gives defaults', async () => {
    await AsyncStorage.setItem('cc.reminders:a', '{nope');
    expect(await loadReminderState('a')).toEqual(DEFAULT_REMINDER_STATE);
    await AsyncStorage.setItem('cc.reminders:a', 'null');
    expect(await loadReminderState('a')).toEqual(DEFAULT_REMINDER_STATE);
    await AsyncStorage.setItem('cc.reminders:a', '[1]');
    expect(await loadReminderState('a')).toEqual(DEFAULT_REMINDER_STATE);
  });
  it('merges field by field, rejecting wrongly typed fields', async () => {
    await AsyncStorage.setItem(
      'cc.reminders:a',
      JSON.stringify({
        reminderOn: true, nudgeOn: 'yes', variant: 1.5, offersMade: 1, completionsSinceOffer: null,
        reminderTime: { weekday: 8, hour: 1, minute: 0 }, lastCompletionAt: 'x', askPending: true,
      })
    );
    const s = await loadReminderState('a');
    expect(s.notificationsOn).toBe(true);
    expect(s.weeklyOn).toBe(true);
    expect(s.checkInOptOut).toBe(true);
    expect(s.variant).toBe(0);
    expect(s.offersMade).toBe(1);
    expect(s.completionsSinceOffer).toBe(0);
    expect(s.reminderTimes).toEqual([]);
    expect(s.lastCompletionAt).toBeNull();
    expect(s.askPending).toBe(true);
  });
  it('migrates the old shape', async () => {
    const put = (o: object) => AsyncStorage.setItem('cc.reminders:a', JSON.stringify(o));
    await put({ reminderOn: true, reminderTime: { weekday: 6, hour: 18, minute: 0 }, nudgeOn: false });
    expect(await loadReminderState('a')).toMatchObject({
      notificationsOn: true, weeklyOn: true,
      reminderTimes: [{ weekday: 6, hour: 18, minute: 0 }], checkInOptOut: true,
    });
    await put({ reminderOn: false, nudgeOn: true });
    expect(await loadReminderState('a')).toMatchObject({
      notificationsOn: true, weeklyOn: false, reminderTimes: [], checkInOptOut: false,
    });
    await put({ reminderOn: false, nudgeOn: false });
    expect(await loadReminderState('a')).toMatchObject({ notificationsOn: false, checkInOptOut: true });
  });
  it('normalizes reminderTimes', async () => {
    const fri = { weekday: 6, hour: 19, minute: 0 };
    const sat = { weekday: 7, hour: 19, minute: 0 };
    const put = (o: object) => AsyncStorage.setItem('cc.reminders:a', JSON.stringify(o));
    await put({ notificationsOn: true, reminderTimes: [sat, 'x', fri, { ...fri, hour: 2 }] });
    expect((await loadReminderState('a')).reminderTimes).toEqual([fri, sat]);
    await put({ notificationsOn: true, reminderTimes: 'nope' });
    expect((await loadReminderState('a')).reminderTimes).toEqual([]);
  });
  it('keeps a valid old reminderTime', async () => {
    await AsyncStorage.setItem('cc.reminders:a', JSON.stringify({ reminderTime: T }));
    expect((await loadReminderState('a')).reminderTimes).toEqual([T]);
  });
});
