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
    const s = applyOfferResult(base({ askPending: true }), 'accepted', T);
    expect(s).toMatchObject({
      reminderOn: true, reminderTime: T, nudgeOn: true,
      askPending: false, offersMade: 1, offerClosed: true,
    });
  });
  it('notNow once, then twice closes', () => {
    const a = applyOfferResult(base({ askPending: true, completionsSinceOffer: 3 }), 'notNow', T);
    expect(a).toMatchObject({ askPending: false, offersMade: 1, completionsSinceOffer: 0, offerClosed: false });
    const b = applyOfferResult(a, 'notNow', T);
    expect(b).toMatchObject({ offersMade: 2, offerClosed: true });
  });
  it('iosDenied closes and leaves switches off', () => {
    const s = applyOfferResult(base({ askPending: true }), 'iosDenied', T);
    expect(s).toMatchObject({ offerClosed: true, askPending: false, reminderOn: false, nudgeOn: false });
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
    const s = base({ reminderOn: true, reminderTime: T, lastCompletionAt: 9, variant: 2 });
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
    expect(s.reminderOn).toBe(true);
    expect(s.nudgeOn).toBe(false);
    expect(s.variant).toBe(0);
    expect(s.offersMade).toBe(1);
    expect(s.completionsSinceOffer).toBe(0);
    expect(s.reminderTime).toBeNull();
    expect(s.lastCompletionAt).toBeNull();
    expect(s.askPending).toBe(true);
  });
  it('keeps a valid reminderTime', async () => {
    await AsyncStorage.setItem('cc.reminders:a', JSON.stringify({ reminderTime: T }));
    expect((await loadReminderState('a')).reminderTime).toEqual(T);
  });
});
