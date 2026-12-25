/**
 * An all-zero game completed on a pre-2.1.0 build cached a 'client' fallback result
 * (the server's empty list threw). Opening its summary must not show the fallback
 * banner: the stale cache is dropped and getSettlements answers 'none' locally.
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockGetSettlements = jest.fn();
const mockRepublish = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), dismissAll: jest.fn() }),
  useFocusEffect: (cb: () => void) => {
    const R = require('react');
    R.useEffect(cb, [cb]);
  },
}));
jest.mock('@/contexts/GameContext', () => ({
  useGame: () => ({ updateGame: jest.fn().mockResolvedValue(undefined), games: [] }),
}));
jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, accountCreatedAt: undefined }),
}));
jest.mock('@/contexts/HelpContext', () => ({
  useHelp: () => ({ registerHelp: () => () => undefined }),
}));
jest.mock('@/contexts/NetworkContext', () => ({ useNetwork: () => ({ isOnline: true }) }));
jest.mock('@/contexts/CurrencyContext', () => ({
  GameCurrencyScope: (props: any) => props.children,
  useCurrency: () => ({
    currency: 'USD',
    formatAmount: (n: number) => `$${n.toFixed(2)}`,
    formatAmountCompact: (n: number) => `$${n.toFixed(2)}`,
  }),
}));
jest.mock('@/hooks/useReduceMotion', () => ({ useReduceMotion: () => false }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/services/firebaseService', () => ({}));
jest.mock('@/services/sharedGameService', () => ({
  publishSharedGame: jest.fn(),
  mintShareId: jest.fn(),
  shareExpiryFrom: jest.fn(),
  republishSharedGameInBackground: (...args: any[]) => mockRepublish(...args),
}));
jest.mock('@/components/HelpSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/AppModal', () => ({
  __esModule: true,
  default: () => null,
  appModalStyles: {},
}));
jest.mock('@/components/ModalButton', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/Button', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/summary/SummaryView', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: (props: any) => R.createElement(R.Fragment, null, props.ListHeaderComponent),
  };
});
jest.mock('@/services/settlementService', () => ({
  ...jest.requireActual('@/services/settlementService'),
  getSettlements: (...args: any[]) => mockGetSettlements(...args),
}));

import GameSummaryContent from '../GameSummaryContent';
import { GameService } from '@/services/gameService';
import type { Game, SettlementResult } from '@/types/game';

function makeGame(cashout: [number, number]): Game {
  return {
    id: 'g1',
    name: 'Friday',
    date: '2026-01-01T00:00:00.000Z',
    status: 'completed',
    players: [
      { id: 'a', name: 'Ann' },
      { id: 'b', name: 'Bob' },
    ],
    transactions: [
      { id: 't1', playerId: 'a', type: 'buyin', amount: 20, timestamp: '2026-01-01T01:00:00.000Z' },
      { id: 't2', playerId: 'b', type: 'buyin', amount: 20, timestamp: '2026-01-01T01:00:00.000Z' },
      { id: 't3', playerId: 'a', type: 'cashout', amount: cashout[0], timestamp: '2026-01-01T02:00:00.000Z' },
      { id: 't4', playerId: 'b', type: 'cashout', amount: cashout[1], timestamp: '2026-01-01T02:00:00.000Z' },
    ],
  } as unknown as Game;
}

const staleClient: SettlementResult = {
  settlements: [],
  algorithm: 'greedy-v1',
  source: 'client',
  error: 'Invalid settlement payload',
} as unknown as SettlementResult;

async function render(game: Game) {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<GameSummaryContent game={game} allowReopen={false} />);
  });
  return r;
}

const hasBanner = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => n.props.accessibilityLabel === 'Dismiss notice').length > 0;

beforeEach(() => {
  mockGetSettlements.mockReset();
  mockRepublish.mockReset();
  jest.spyOn(GameService, 'getCachedSettlements').mockReturnValue(staleClient);
  jest.spyOn(GameService, 'cacheSettlements').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('GameSummaryContent cached fallback', () => {
  it('drops a cached client fallback for an all-zero table and uses the none result', async () => {
    mockGetSettlements.mockResolvedValue({
      settlements: [],
      algorithm: 'none-v1',
      source: 'none',
      generatedAt: 'x',
    });
    const r = await render(makeGame([20, 20]));
    expect(mockGetSettlements).toHaveBeenCalledTimes(1);
    expect(hasBanner(r)).toBe(false);
  });

  it('still shows the banner for a cached client fallback on a non-zero table', async () => {
    const r = await render(makeGame([30, 10]));
    expect(mockGetSettlements).not.toHaveBeenCalled();
    expect(hasBanner(r)).toBe(true);
  });
});

describe('GameSummaryContent Retry republishes a shared link (bug-769)', () => {
  const shared = (g: Game): Game => ({ ...g, shareId: 'abcdefghij0123456789', shareAcked: true });
  const pressRetry = async (r: TestRenderer.ReactTestRenderer) => {
    const btn = r.root.findAll((n: any) => n.props.accessibilityLabel === 'Retry for optimal settlements' && n.props.onPress)[0];
    await act(async () => {
      await btn.props.onPress();
    });
  };

  it('republishes when Retry changes the settlements of an acked share', async () => {
    const server = [{ from: 'Bob', to: 'Ann', amount: 10 }];
    mockGetSettlements.mockResolvedValue({ settlements: server, algorithm: 'milp', source: 'server', generatedAt: 'x' });
    const r = await render(shared(makeGame([30, 10])));
    await pressRetry(r);
    expect(mockRepublish).toHaveBeenCalledTimes(1);
    expect(mockRepublish.mock.calls[0][0]).toMatchObject({
      uid: 'u1',
      settlements: server,
      game: expect.objectContaining({ shareId: 'abcdefghij0123456789' }),
    });
  });

  it('does not republish when Retry returns the settlements already shown', async () => {
    mockGetSettlements.mockResolvedValue({ settlements: [], algorithm: 'milp', source: 'server', generatedAt: 'x' });
    const r = await render(shared(makeGame([30, 10])));
    await pressRetry(r);
    expect(mockRepublish).not.toHaveBeenCalled();
  });

  it('does not republish a game that was never shared', async () => {
    mockGetSettlements.mockResolvedValue({
      settlements: [{ from: 'Bob', to: 'Ann', amount: 10 }],
      algorithm: 'milp',
      source: 'server',
      generatedAt: 'x',
    });
    const r = await render(makeGame([30, 10]));
    await pressRetry(r);
    expect(mockRepublish).not.toHaveBeenCalled();
  });
});

describe('GameSummaryContent server re-solve on open republishes a shared link (bug-769)', () => {
  const shared = (g: Game): Game => ({ ...g, shareId: 'abcdefghij0123456789', shareAcked: true });

  beforeEach(() => {
    // No valid cache: the summary solves on open.
    (GameService.getCachedSettlements as jest.Mock).mockReturnValue(null);
  });

  it('republishes when the solve on open changes the settlements of an acked share', async () => {
    const game = shared(makeGame([30, 10]));
    const shown = GameService.generateGameSummary(game).settlements;
    const server = [{ from: 'Bob', to: 'Ann', amount: 5 }];
    expect(server).not.toEqual(shown);
    mockGetSettlements.mockResolvedValue({ settlements: server, algorithm: 'milp', source: 'server', generatedAt: 'x' });
    await render(game);
    expect(mockRepublish).toHaveBeenCalledTimes(1);
    expect(mockRepublish.mock.calls[0][0]).toMatchObject({ uid: 'u1', settlements: server });
  });

  it('does not republish when the solve on open matches what was shown', async () => {
    const game = shared(makeGame([30, 10]));
    const shown = GameService.generateGameSummary(game).settlements;
    mockGetSettlements.mockResolvedValue({ settlements: shown, algorithm: 'milp', source: 'server', generatedAt: 'x' });
    await render(game);
    expect(mockGetSettlements).toHaveBeenCalledTimes(1);
    expect(mockRepublish).not.toHaveBeenCalled();
  });

  it('does not republish a game that was never shared', async () => {
    mockGetSettlements.mockResolvedValue({
      settlements: [{ from: 'Bob', to: 'Ann', amount: 5 }],
      algorithm: 'milp',
      source: 'server',
      generatedAt: 'x',
    });
    await render(makeGame([30, 10]));
    expect(mockRepublish).not.toHaveBeenCalled();
  });
});

describe('GameSummaryContent header date (4B)', () => {
  it('shows the date as "Dec 24, 2026", like the rest of the app', async () => {
    const game = { ...makeGame([30, 10]), date: new Date(2026, 11, 24, 12).toISOString() } as unknown as Game;
    const r = await render(game);
    const texts = r.root.findAll((n: any) => typeof n.props.children === 'string').map((n: any) => n.props.children);
    expect(texts).toContain('Dec 24, 2026');
    expect(texts).not.toContain('12/24/2026');
  });
});
