/**
 * The Account "played game" route renders the shared summary for a stored game by id,
 * read-only (no Reopen), and never touches activeGame.
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockBack = jest.fn();
const mockSetActiveGame = jest.fn();
let mockGames: any[] = [];
let mockParams: { gameId?: string } = {};

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => mockParams,
}));

jest.mock('@/contexts/GameContext', () => ({
  useGame: () => ({ games: mockGames, setActiveGame: mockSetActiveGame }),
}));

jest.mock('@/components/summary/GameSummaryContent', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: (props: any) =>
      R.createElement('summary-stub', { gameId: props.game.id, allowReopen: props.allowReopen }),
  };
});

import PlayedGameScreen from '../played-game';

function render() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PlayedGameScreen />);
  });
  return r;
}

beforeEach(() => {
  mockBack.mockClear();
  mockSetActiveGame.mockClear();
  mockGames = [{ id: 'g1' }, { id: 'g2' }];
  mockParams = { gameId: 'g2' };
});

describe('PlayedGameScreen', () => {
  it('renders the summary for the gameId with allowReopen false', () => {
    const r = render();
    const stub = r.root.findAllByType('summary-stub' as any)[0];
    expect(stub.props.gameId).toBe('g2');
    expect(stub.props.allowReopen).toBe(false);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('never calls setActiveGame', () => {
    render();
    expect(mockSetActiveGame).not.toHaveBeenCalled();
  });

  it('goes back when the game id is not found', () => {
    mockParams = { gameId: 'missing' };
    const r = render();
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(r.toJSON()).toBeNull();
  });
});
