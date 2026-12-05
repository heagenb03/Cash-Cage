import { recordFirstCompletion, shouldRecordFirstCompletion } from '@/services/reminderCompletion';
import { updateReminderState } from '@/hooks/useReminderSync';

jest.mock('@/hooks/useReminderSync', () => ({ updateReminderState: jest.fn() }));

const update = updateReminderState as jest.Mock;

const base = {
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

beforeEach(() => {
  jest.clearAllMocks();
  update.mockResolvedValue(true);
});

describe('recordFirstCompletion', () => {
  it('on iOS applies the first completion through the serialized update', async () => {
    await recordFirstCompletion('u1', [], 'ios', () => 1234);
    expect(update).toHaveBeenCalledWith('u1', [], expect.any(Function));
    const transform = update.mock.calls[0][2];
    expect(transform({ ...base })).toMatchObject({ askPending: true, lastCompletionAt: 1234 });
  });

  it('does nothing on android', async () => {
    await recordFirstCompletion('u1', [], 'android', () => 1);
    expect(update).not.toHaveBeenCalled();
  });

  it('never throws if the update rejects', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    update.mockRejectedValue(new Error('disk'));
    await expect(recordFirstCompletion('u1', [], 'ios', () => 1)).resolves.toBeUndefined();
    warn.mockRestore();
  });
});

describe('shouldRecordFirstCompletion', () => {
  it('is false for a reopened game even when not counted yet',()=>{ expect(shouldRecordFirstCompletion({ reopened: true }, false)).toBe(false); });
  it('is true for a never-reopened, uncounted game',()=>{ expect(shouldRecordFirstCompletion({}, false)).toBe(true); });
  it('is true when reopened is false',()=>{ expect(shouldRecordFirstCompletion({ reopened: false }, false)).toBe(true); });
  it('is false when already counted',()=>{ expect(shouldRecordFirstCompletion({}, true)).toBe(false); });
});
