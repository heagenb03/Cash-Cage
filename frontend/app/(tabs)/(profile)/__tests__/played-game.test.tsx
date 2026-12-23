/**
 * The Account "played game" route renders the shared summary for a stored game by id,
 * read-only (no Reopen), and never touches activeGame.
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockGoBack = jest.fn();
let mockCanGoBack = true;
const mockSetActiveGame = jest.fn();
let mockGames: any[] = [];
let mockParams: { gameId?: string } = {};
let mockIsPro = true;
let mockTierKnown = true;
let mockLoadedUid: string | null = 'u1';

jest.mock('@/hooks/useTrackScreen', () => ({ useTrackScreen: jest.fn() }));
jest.mock('@/hooks/useGuardedRouter', () => ({ useGuardedRouter: () => ({ push: jest.fn() }) }));
jest.mock('expo-router', () => ({
  useNavigation: () => ({ goBack: mockGoBack, canGoBack: () => mockCanGoBack }),
  useLocalSearchParams: () => mockParams,
}));

jest.mock('@/contexts/GameContext', () => ({
  useGame: () => ({ games: mockGames, setActiveGame: mockSetActiveGame, loadedUid: mockLoadedUid }),
}));

jest.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, isPro: mockIsPro, tierKnown: mockTierKnown }),
}));

jest.mock('@/components/Button', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: (props: any) => R.createElement('button-stub', { title: props.title, onPress: props.onPress }),
  };
});

jest.mock('@/components/PaywallModal', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: (props: any) =>
      R.createElement('paywall-stub', {
        visible: props.visible,
        trigger: props.trigger,
        onClose: props.onClose,
      }),
  };
});

jest.mock('@/components/summary/SummaryEmptyState', () => {
  const R = require('react');
  return { __esModule: true, default: (props: any) => R.createElement('empty-stub', { label: props.label, icon: props.icon }) };
});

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
  mockGoBack.mockClear();
  mockCanGoBack = true;
  mockSetActiveGame.mockClear();
  mockGames = [{ id: 'g1' }, { id: 'g2' }];
  mockParams = { gameId: 'g2' };
  mockIsPro = true;
  mockTierKnown = true;
  mockLoadedUid = 'u1';
});

describe('PlayedGameScreen', () => {
  it('renders the summary for the gameId with allowReopen false', () => {
    const r = render();
    const stub = r.root.findAllByType('summary-stub' as any)[0];
    expect(stub.props.gameId).toBe('g2');
    expect(stub.props.allowReopen).toBe(false);
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('never calls setActiveGame', () => {
    render();
    expect(mockSetActiveGame).not.toHaveBeenCalled();
  });

  it('goes back through the stack navigation when the game id is not found', () => {
    mockParams = { gameId: 'missing' };
    render();
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  it('never leaves a blank screen: a missing game renders the empty state', () => {
    mockParams = { gameId: 'missing' };
    const r = render();
    expect(r.root.findAllByType('empty-stub' as any)).toHaveLength(1);
    expect(r.toJSON()).not.toBeNull();
  });

  it('does not call goBack when the stack cannot go back, and still shows the empty state', () => {
    mockCanGoBack = false;
    mockParams = { gameId: 'missing' };
    const r = render();
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(r.root.findAllByType('empty-stub' as any)).toHaveLength(1);
  });

  describe('free-history gate', () => {
    const LOCK =
      'Free accounts can open their 10 most recent games. Upgrade to open every game.';
    // g0 is newest ... g10 is the oldest (11 completed games).
    function elevenGames() {
      return Array.from({ length: 11 }, (_, i) => ({
        id: `g${i}`,
        status: 'completed',
        date: new Date(2026, 0, 30 - i),
      }));
    }
    beforeEach(() => {
      mockIsPro = false;
      mockGames = elevenGames();
    });

    it('free: the oldest game shows the lock copy and no summary', () => {
      mockParams = { gameId: 'g10' };
      const r = render();
      const empty = r.root.findAllByType('empty-stub' as any);
      expect(empty).toHaveLength(1);
      expect(empty[0].props.label).toBe(LOCK);
      expect(empty[0].props.icon).toBe('lock-closed-outline');
      expect(r.root.findAllByType('summary-stub' as any)).toHaveLength(0);
      const paywall = () => r.root.findAllByType('paywall-stub' as any)[0];
      expect(paywall().props.visible).toBe(false);
      act(() => {
        r.root.findAllByType('button-stub' as any)[0].props.onPress();
      });
      expect(paywall().props.visible).toBe(true);
      expect(paywall().props.trigger).toEqual({ kind: 'history' });
      act(() => {
        paywall().props.onClose();
      });
      expect(paywall().props.visible).toBe(false);
    });

    it('free: the 10th newest opens', () => {
      mockParams = { gameId: 'g9' };
      const r = render();
      expect(r.root.findAllByType('summary-stub' as any)).toHaveLength(1);
      expect(r.root.findAllByType('paywall-stub' as any)).toHaveLength(0);
    });

    it('pro: every game opens', () => {
      mockIsPro = true;
      mockParams = { gameId: 'g10' };
      const r = render();
      expect(r.root.findAllByType('summary-stub' as any)).toHaveLength(1);
    });

    it('tier not known yet: loading view, never the lock', () => {
      mockTierKnown = false;
      mockParams = { gameId: 'g10' };
      const r = render();
      const empty = r.root.findAllByType('empty-stub' as any);
      expect(empty).toHaveLength(1);
      expect(empty[0].props.label).toBe('Loading game');
      expect(JSON.stringify(r.toJSON())).not.toContain('lock-closed-outline');
      expect(r.root.findAllByType('summary-stub' as any)).toHaveLength(0);
      expect(r.root.findAllByType('button-stub' as any)).toHaveLength(0);
    });

    it('a locked game does not call goBack', () => {
      mockParams = { gameId: 'g10' };
      render();
      expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('games not loaded yet: loading, no goBack', () => {
      mockLoadedUid = null;
      mockParams = { gameId: 'missing' };
      const r = render();
      const empty = r.root.findAllByType('empty-stub' as any);
      expect(empty).toHaveLength(1);
      expect(empty[0].props.label).toBe('Loading game');
      expect(mockGoBack).not.toHaveBeenCalled();
    });

    it("another account's games loaded (A then B): loading, no lock, no summary, no goBack", () => {
      mockLoadedUid = 'A';
      mockParams = { gameId: 'g10' };
      const r = render();
      const empty = r.root.findAllByType('empty-stub' as any);
      expect(empty).toHaveLength(1);
      expect(empty[0].props.label).toBe('Loading game');
      expect(JSON.stringify(r.toJSON())).not.toContain('lock-closed-outline');
      expect(r.root.findAllByType('summary-stub' as any)).toHaveLength(0);
      expect(r.root.findAllByType('button-stub' as any)).toHaveLength(0);
      expect(mockGoBack).not.toHaveBeenCalled();
    });
  });
});
