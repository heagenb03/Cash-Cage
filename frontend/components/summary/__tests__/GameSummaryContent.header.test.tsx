/**
 * Summary header date line: hidden when the game's date can't be formatted, so no
 * empty line sits under the title.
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

beforeEach(() => {
  mockGetSettlements.mockReset();
  jest.spyOn(GameService, 'getCachedSettlements').mockReturnValue(staleClient);
  jest.spyOn(GameService, 'cacheSettlements').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

const textNodesWith = (r: TestRenderer.ReactTestRenderer, value: string) =>
  r.root.findAll(n => n.props.children === value);

describe('GameSummaryContent header date', () => {
  it('shows the short date for a valid game date', async () => {
    const r = await render({ ...makeGame([30, 10]), date: new Date('2026-12-24T20:00:00') });
    expect(textNodesWith(r, 'Dec 24, 2026').length).toBeGreaterThan(0);
  });

  it('renders no date line for an invalid game date', async () => {
    const r = await render({ ...makeGame([30, 10]), date: new Date('not-a-date') });
    expect(textNodesWith(r, '')).toHaveLength(0);
  });
});
