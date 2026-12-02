import type { Game } from '@/types/game';
import {
  buildGamesCsv,
  csvFileName,
  exportOutcomeAlert,
  performExport,
  type ExportDeps,
} from '@/utils/csvExport';

const NOW = new Date(2026, 11, 1, 10);

const game = (id: string, status: 'active' | 'completed'): Game =>
  ({
    id,
    name: 'G',
    date: new Date(2026, 0, 5, 12),
    status,
    players: [{ id: 'p1', name: 'Ann' }],
    transactions: [],
    createdAt: new Date(2026, 0, 5, 12),
  }) as Game;

function makeDeps(over: Partial<ExportDeps> = {}): ExportDeps {
  return {
    isPro: true,
    gamesLoading: false,
    remoteSettled: true,
    currencyReady: true,
    games: [game('a', 'completed')],
    accountCurrency: 'USD',
    getSaved: jest.fn().mockResolvedValue([]),
    share: jest.fn().mockResolvedValue(undefined),
    now: () => NOW,
    log: jest.fn(),
    ...over,
  };
}

describe('performExport', () => {
  it('free user gets paywall even with no games and while loading', async () => {
    const deps = makeDeps({ isPro: false, games: [], gamesLoading: true, remoteSettled: false });
    await expect(performExport(deps)).resolves.toBe('paywall');
    expect(deps.getSaved).not.toHaveBeenCalled();
    expect(deps.share).not.toHaveBeenCalled();
  });

  it('Pro while gamesLoading -> loading', async () => {
    const deps = makeDeps({ gamesLoading: true });
    await expect(performExport(deps)).resolves.toBe('loading');
    expect(deps.share).not.toHaveBeenCalled();
  });

  it('Pro with remoteSettled false -> loading', async () => {
    const deps = makeDeps({ remoteSettled: false });
    await expect(performExport(deps)).resolves.toBe('loading');
    expect(deps.share).not.toHaveBeenCalled();
  });

  it('Pro with currencyReady false -> loading', async () => {
    const deps = makeDeps({ currencyReady: false });
    await expect(performExport(deps)).resolves.toBe('loading');
    expect(deps.getSaved).not.toHaveBeenCalled();
    expect(deps.share).not.toHaveBeenCalled();
  });

  it('Pro with only active games -> empty', async () => {
    const deps = makeDeps({ games: [game('a', 'active')] });
    await expect(performExport(deps)).resolves.toBe('empty');
    expect(deps.share).not.toHaveBeenCalled();
  });

  it('Pro with completed games shares csvFileName(now) and the built CSV -> shared', async () => {
    const games = [game('a', 'completed'), game('b', 'active')];
    const deps = makeDeps({ games });
    await expect(performExport(deps)).resolves.toBe('shared');
    expect(deps.share).toHaveBeenCalledTimes(1);
    expect(deps.share).toHaveBeenCalledWith(
      csvFileName(NOW),
      buildGamesCsv(games, [], 'USD'),
    );
  });

  it('share throws -> failed, log called with the error', async () => {
    const err = new Error('boom');
    const deps = makeDeps({ share: jest.fn().mockRejectedValue(err) });
    await expect(performExport(deps)).resolves.toBe('failed');
    expect(deps.log).toHaveBeenCalledWith(err);
  });

  it('getSaved throws -> failed', async () => {
    const err = new Error('nope');
    const deps = makeDeps({ getSaved: jest.fn().mockRejectedValue(err) });
    await expect(performExport(deps)).resolves.toBe('failed');
    expect(deps.log).toHaveBeenCalledWith(err);
    expect(deps.share).not.toHaveBeenCalled();
  });
});

describe('exportOutcomeAlert', () => {
  it('returns the fixed copy per outcome and null for paywall/shared', () => {
    expect(exportOutcomeAlert('paywall')).toBeNull();
    expect(exportOutcomeAlert('shared')).toBeNull();
    expect(exportOutcomeAlert('loading')).toEqual({
      title: 'Games still loading',
      message: 'Try again in a moment, once your games finish loading.',
    });
    expect(exportOutcomeAlert('empty')).toEqual({
      title: 'Nothing to export',
      message: 'No completed games to export.',
    });
    expect(exportOutcomeAlert('failed')).toEqual({
      title: 'Export failed',
      message: 'The file could not be created or shared. Please try again.',
    });
  });
});
