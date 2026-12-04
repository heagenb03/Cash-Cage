import { recordFirstCompletion } from '@/services/reminderCompletion';
import { loadReminderState, saveReminderState } from '@/services/reminderPrefs';
import { refreshReminders } from '@/hooks/useReminderSync';

jest.mock('@/services/reminderPrefs', () => ({
  ...jest.requireActual('@/services/reminderPrefs'),
  loadReminderState: jest.fn(),
  saveReminderState: jest.fn(),
}));
jest.mock('@/hooks/useReminderSync', () => ({ refreshReminders: jest.fn() }));

const load = loadReminderState as jest.Mock;
const save = saveReminderState as jest.Mock;
const refresh = refreshReminders as jest.Mock;

const base = {
  reminderOn: false,
  reminderTime: null,
  nudgeOn: false,
  lastCompletionAt: null,
  askPending: false,
  offersMade: 0,
  completionsSinceOffer: 0,
  offerClosed: false,
  variant: 0,
};

beforeEach(() => {
  jest.clearAllMocks();
  load.mockResolvedValue({ ...base });
  save.mockResolvedValue(undefined);
  refresh.mockResolvedValue(undefined);
});

describe('recordFirstCompletion', () => {
  it('on iOS saves askPending + lastCompletionAt, then refreshes', async () => {
    const order: string[] = [];
    save.mockImplementation(async () => {
      order.push('save');
    });
    refresh.mockImplementation(async () => {
      order.push('refresh');
    });
    await recordFirstCompletion('u1', [], 'ios', () => 1234);
    expect(save).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ askPending: true, lastCompletionAt: 1234 }),
    );
    expect(refresh).toHaveBeenCalledWith('u1', []);
    expect(order).toEqual(['save', 'refresh']);
  });

  it('does nothing on android', async () => {
    await recordFirstCompletion('u1', [], 'android', () => 1);
    expect(load).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('never throws on a storage error', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    load.mockRejectedValue(new Error('disk'));
    await expect(recordFirstCompletion('u1', [], 'ios', () => 1)).resolves.toBeUndefined();
    expect(refresh).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
