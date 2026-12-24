import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/services/reminderScheduler', () => ({
  rebuildReminders: jest.fn(() => Promise.resolve()),
  cancelAllReminders: jest.fn(() => Promise.resolve()),
  configureNotificationHandler: jest.fn(),
  defaultNotifDeps: () => ({ platformOS: 'ios' }),
}));
jest.mock('@/services/reminderPrefs', () => ({
  loadReminderState: jest.fn(),
  saveReminderState: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/services/savedPlayersService', () => ({
  getSavedPlayers: jest.fn(() => Promise.resolve([{}, {}, {}])),
}));

import { refreshReminders, updateReminderState, useReminderSync } from '@/hooks/useReminderSync';
import type { AppStateLike } from '@/hooks/useReviewOnOpen';
import { loadReminderState, saveReminderState } from '@/services/reminderPrefs';
import { cancelAllReminders, rebuildReminders } from '@/services/reminderScheduler';
import type { Game } from '@/types/game';
import { suggestReminderTime } from '@/utils/reminderSchedule';

const mockRebuild = rebuildReminders as jest.Mock;
const mockCancel = cancelAllReminders as jest.Mock;
const mockLoad = loadReminderState as jest.Mock;
const mockSave = saveReminderState as jest.Mock;

const baseState = {
  notificationsOn: true,
  weeklyOn: true,
  reminderTimes: [{ weekday: 6, hour: 18, minute: 0 }],
  checkInOptOut: true,
  lastCompletionAt: null as number | null,
  askPending: false,
  offersMade: 0,
  completionsSinceOffer: 0,
  offerClosed: false,
  variant: 0,
};

function game(status: 'active' | 'completed', createdAt: unknown): Game {
  return { id: String(Math.random()), status, createdAt } as unknown as Game;
}

function makeSource(initial = 'active') {
  let cb: ((s: string) => void) | null = null;
  const source: AppStateLike & { emit(s: string): void } = {
    currentState: initial,
    addEventListener: (_t, fn) => {
      cb = fn;
      return { remove: jest.fn() };
    },
    emit(s: string) {
      source.currentState = s;
      cb?.(s);
    },
  };
  return source;
}

type Props = { uid: string | null; gamesLoaded: boolean; games: Game[]; src: AppStateLike; refreshKey?: number };
function Harness(p: Props) {
  useReminderSync({
    uid: p.uid,
    gamesLoaded: p.gamesLoaded,
    games: p.games,
    appStateSource: p.src,
    refreshKey: p.refreshKey,
  });
  return null;
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
}

const mounted: TestRenderer.ReactTestRenderer[] = [];
function mount(props: Props) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Harness {...props} />);
  });
  mounted.push(r);
  return {
    update: (next: Props) =>
      act(() => {
        r.update(<Harness {...next} />);
      }),
  };
}

// Unmounting resets the module's active uid to unknown, so tests stay independent.
afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((r) => r.unmount());
  });
});

beforeEach(() => {
  jest.clearAllMocks();
  mockLoad.mockImplementation(async (uid: string) => ({ ...baseState, askPending: uid === 'B' }));
});

describe('refreshReminders weekly fill', () => {
  it('fills an empty weekly list from games', async () => {
    mockLoad.mockResolvedValue({ ...baseState, reminderTimes: [] });
    const games = [game('completed', new Date(2026, 10, 6, 20, 0))];
    await refreshReminders('A', games, { deps: { platformOS: 'ios' } });
    const expected = [suggestReminderTime(games)];
    expect(mockSave.mock.calls[0][1].reminderTimes).toEqual(expected);
    expect(mockRebuild.mock.calls[0][0].state.reminderTimes).toEqual(expected);
  });
});

describe('refreshReminders lastCompletionAt', () => {
  it('moves lastCompletionAt forward when games hold a newer completion', async () => {
    const day1 = new Date('2026-11-01T00:00:00Z').getTime();
    const day5 = new Date('2026-11-05T00:00:00Z').getTime();
    mockLoad.mockResolvedValue({ ...baseState, lastCompletionAt: day1 });
    await refreshReminders('A', [game('completed', new Date(day5))], {
      deps: { platformOS: 'ios' },
    });
    expect(mockSave.mock.calls[0][1].lastCompletionAt).toBe(day5);
    expect(mockRebuild.mock.calls[0][0].state.lastCompletionAt).toBe(day5);
  });

  it('keeps a newer stored lastCompletionAt', async () => {
    const day1 = new Date('2026-11-01T00:00:00Z').getTime();
    const day5 = new Date('2026-11-05T00:00:00Z').getTime();
    mockLoad.mockResolvedValue({ ...baseState, lastCompletionAt: day5 });
    await refreshReminders('A', [game('completed', new Date(day1))], {
      deps: { platformOS: 'ios' },
    });
    expect(mockSave.mock.calls[0][1].lastCompletionAt).toBe(day5);
  });
});

describe('useReminderSync', () => {
  it('cancels then rebuilds for the new uid', async () => {
    const src = makeSource();
    const m = mount({ uid: 'A', gamesLoaded: true, games: [], src });
    await flush();
    m.update({ uid: 'B', gamesLoaded: true, games: [], src });
    await flush();
    const cancelLast = Math.max(...mockCancel.mock.invocationCallOrder);
    const bCall = mockRebuild.mock.calls.findIndex((c) => c[0].uid === 'B');
    expect(bCall).toBeGreaterThanOrEqual(0);
    expect(mockRebuild.mock.invocationCallOrder[bCall]).toBeGreaterThan(cancelLast);
    const b = mockRebuild.mock.calls[bCall][0];
    expect(b.state.askPending).toBe(true);
    expect(b.savedPlayerCount).toBe(3);
  });

  it('null uid cancels and does not rebuild', async () => {
    const src = makeSource();
    const m = mount({ uid: 'A', gamesLoaded: true, games: [], src });
    await flush();
    mockRebuild.mockClear();
    mockCancel.mockClear();
    m.update({ uid: null, gamesLoaded: true, games: [], src });
    await flush();
    expect(mockCancel).toHaveBeenCalled();
    expect(mockRebuild).not.toHaveBeenCalled();
  });

  it('android: refresh loads and saves nothing, but a uid change still cancels', async () => {
    const src = makeSource();
    await refreshReminders('A', [], { deps: { platformOS: 'android' } });
    expect(mockLoad).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRebuild).not.toHaveBeenCalled();
    const ok = await updateReminderState('A', [], (s) => s, { deps: { platformOS: 'android' } });
    expect(ok).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
    mount({ uid: 'A', gamesLoaded: true, games: [], src });
    await flush();
    expect(mockCancel).toHaveBeenCalled();
  });

  it('waits for games before rebuilding', async () => {
    const src = makeSource();
    const m = mount({ uid: 'A', gamesLoaded: false, games: [], src });
    await flush();
    expect(mockRebuild).not.toHaveBeenCalled();
    m.update({ uid: 'A', gamesLoaded: true, games: [], src });
    await flush();
    expect(mockRebuild).toHaveBeenCalledTimes(1);
  });

  it('refreshes again when refreshKey changes (a server merge changed games)', async () => {
    const src = makeSource();
    const later = [game('completed', new Date('2026-12-20T22:00:00Z'))];
    const m = mount({ uid: 'A', gamesLoaded: true, games: [], src, refreshKey: 0 });
    await flush();
    mockRebuild.mockClear();
    m.update({ uid: 'A', gamesLoaded: true, games: later, src, refreshKey: 0 });
    await flush();
    expect(mockRebuild).not.toHaveBeenCalled(); // a games change alone does not rebuild
    m.update({ uid: 'A', gamesLoaded: true, games: later, src, refreshKey: 1 });
    await flush();
    expect(mockRebuild).toHaveBeenCalledTimes(1);
  });

  it('a refreshKey change before games load does not rebuild', async () => {
    const src = makeSource();
    const m = mount({ uid: 'A', gamesLoaded: false, games: [], src, refreshKey: 0 });
    await flush();
    m.update({ uid: 'A', gamesLoaded: false, games: [], src, refreshKey: 1 });
    await flush();
    expect(mockRebuild).not.toHaveBeenCalled();
  });

  it('refreshes on background to active', async () => {
    const src = makeSource();
    mount({ uid: 'A', gamesLoaded: true, games: [], src });
    await flush();
    mockRebuild.mockClear();
    act(() => src.emit('background'));
    await flush();
    expect(mockRebuild).not.toHaveBeenCalled();
    act(() => src.emit('active'));
    await flush();
    expect(mockRebuild).toHaveBeenCalledTimes(1);
  });

  it('fills lastCompletionAt from the latest completed game when null', async () => {
    const src = makeSource();
    const games = [
      game('completed', new Date('2026-11-01T00:00:00Z')),
      game('completed', '2026-11-20T00:00:00Z'),
      game('active', new Date('2026-12-01T00:00:00Z')),
      game('completed', 'garbage'),
    ];
    mount({ uid: 'A', gamesLoaded: true, games, src });
    await flush();
    const want = new Date('2026-11-20T00:00:00Z').getTime();
    expect(mockSave).toHaveBeenCalledWith(
      'A',
      expect.objectContaining({ lastCompletionAt: want, variant: 1 }),
    );
    expect(mockRebuild.mock.calls[0][0].state.lastCompletionAt).toBe(want);
  });

  it('does not schedule A after the switch to B (in-flight refresh is skipped)', async () => {
    const src = makeSource();
    let releaseA!: () => void;
    mockLoad.mockImplementation((uid: string) =>
      uid === 'A'
        ? new Promise((res) => {
            releaseA = () => res({ ...baseState });
          })
        : Promise.resolve({ ...baseState }),
    );
    const m = mount({ uid: 'A', gamesLoaded: true, games: [], src });
    await flush(); // A's refresh is now pending inside loadReminderState
    m.update({ uid: 'B', gamesLoaded: true, games: [], src });
    await flush();
    act(() => releaseA());
    await flush();
    expect(mockRebuild.mock.calls.some((c) => c[0].uid === 'A')).toBe(false);
    expect(mockRebuild.mock.calls.some((c) => c[0].uid === 'B')).toBe(true);
    const lastCancel = Math.max(...mockCancel.mock.invocationCallOrder);
    const bIdx = mockRebuild.mock.calls.findIndex((c) => c[0].uid === 'B');
    expect(mockRebuild.mock.invocationCallOrder[bIdx]).toBeGreaterThan(lastCancel);
  });

  it('does not refresh B from the previous account games while gamesLoaded is false', async () => {
    const src = makeSource();
    const aGames = [game('completed', new Date('2026-11-20T00:00:00Z'))];
    const m = mount({ uid: 'A', gamesLoaded: true, games: aGames, src });
    await flush();
    mockRebuild.mockClear();
    mockSave.mockClear();
    // Consumer reports gamesLoaded=false until the context has loaded B's games.
    m.update({ uid: 'B', gamesLoaded: false, games: aGames, src });
    await flush();
    expect(mockRebuild).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    m.update({ uid: 'B', gamesLoaded: true, games: [], src });
    await flush();
    expect(mockSave.mock.calls.every((c) => c[1].lastCompletionAt === null)).toBe(true);
    expect(mockRebuild.mock.calls[0][0].uid).toBe('B');
  });

  it('serializes overlapping direct refreshReminders calls', async () => {
    const events: string[] = [];
    let release!: () => void;
    mockRebuild.mockImplementationOnce(
      () =>
        new Promise<void>((res) => {
          events.push('start1');
          release = () => {
            events.push('end1');
            res();
          };
        }),
    );
    mockRebuild.mockImplementationOnce(async () => {
      events.push('start2');
    });
    const p1 = refreshReminders('A', []);
    const p2 = refreshReminders('A', []);
    await flush();
    expect(events).toEqual(['start1']);
    release();
    await act(async () => {
      await Promise.all([p1, p2]);
    });
    expect(events).toEqual(['start1', 'end1', 'start2']);
  });

  it('a stale refresh neither saves nor rebuilds', async () => {
    await refreshReminders('A', [], { isCurrent: () => false });
    expect(mockLoad).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRebuild).not.toHaveBeenCalled();
    let calls = 0;
    await refreshReminders('A', [], { isCurrent: () => ++calls < 2 });
    expect(mockLoad).toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRebuild).not.toHaveBeenCalled();
  });

  it('updateReminderState and a concurrent refresh never interleave', async () => {
    // Store emulates AsyncStorage; the first load is slow so an interleaved refresh would read S0.
    let stored: any = { ...baseState };
    let releaseFirstLoad!: () => void;
    let first = true;
    mockLoad.mockImplementation(async () => {
      const snapshot = { ...stored };
      if (first) {
        first = false;
        await new Promise<void>((r) => (releaseFirstLoad = r));
      }
      return snapshot;
    });
    mockSave.mockImplementation(async (_uid: string, s: any) => {
      stored = { ...s };
    });
    const refreshFirst = refreshReminders('A', []);
    const update = updateReminderState('A', [], (s) => ({ ...s, askPending: true, lastCompletionAt: 99 }));
    const refreshLast = refreshReminders('A', []);
    await flush();
    releaseFirstLoad();
    let saved = false;
    await act(async () => {
      await refreshFirst;
      saved = await update;
      await refreshLast;
    });
    expect(saved).toBe(true);
    expect(stored.askPending).toBe(true);
    expect(stored.lastCompletionAt).toBe(99);
    expect(stored.variant).toBe(3);
  });

  it('updateReminderState resolves false when the save fails, and does not throw', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockLoad.mockResolvedValue({ ...baseState });
    mockSave.mockRejectedValueOnce(new Error('disk'));
    await expect(updateReminderState('A', [], (s) => s)).resolves.toBe(false);
    warn.mockRestore();
  });

  it('updateReminderState queued for A is skipped once the active uid flips to B', async () => {
    const src = makeSource();
    const m = mount({ uid: 'A', gamesLoaded: false, games: [], src });
    await flush();
    mockCancel.mockClear();
    let release!: () => void;
    mockLoad.mockImplementationOnce(
      () => new Promise((res) => (release = () => res({ ...baseState }))),
    );
    const blocker = refreshReminders('A', []);
    const queued = updateReminderState('A', [], (s) => ({ ...s, askPending: true }));
    await flush();
    m.update({ uid: 'B', gamesLoaded: false, games: [], src });
    mockSave.mockClear();
    mockRebuild.mockClear();
    release();
    let saved = true;
    await act(async () => {
      await blocker;
      saved = await queued;
    });
    expect(saved).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRebuild).not.toHaveBeenCalled();
  });

  it('updateReminderState for the active uid still saves and rebuilds', async () => {
    const src = makeSource();
    mount({ uid: 'A', gamesLoaded: false, games: [], src });
    await flush();
    mockLoad.mockResolvedValue({ ...baseState });
    let saved = false;
    await act(async () => {
      saved = await updateReminderState('A', [], (s) => ({ ...s, askPending: true }));
    });
    expect(saved).toBe(true);
    expect(mockSave).toHaveBeenCalledWith('A', expect.objectContaining({ askPending: true }));
    expect(mockRebuild).toHaveBeenCalledTimes(1);
  });
});
