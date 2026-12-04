import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/utils/reviewPrompt', () => ({
  ...jest.requireActual('@/utils/reviewPrompt'),
  maybeAskForReview: jest.fn(() => Promise.resolve(false)),
}));

import { useReviewOnOpen, type AppStateLike } from '@/hooks/useReviewOnOpen';
import { maybeAskForReview } from '@/utils/reviewPrompt';
import type { Game } from '@/types/game';

const mockAsk = maybeAskForReview as jest.Mock;
const NOW = new Date('2026-12-03T12:00:00Z').getTime();
const created = new Date('2026-11-01T00:00:00Z');

function game(status: 'active' | 'completed', lastTs: number = NOW - 48 * 3_600_000): Game {
  return {
    id: String(Math.random()),
    status,
    createdAt: new Date(lastTs),
    players: [],
    transactions: [],
  } as unknown as Game;
}
const completed2 = [game('completed'), game('completed')];

function makeSource(initial = 'active') {
  let cb: ((s: string) => void) | null = null;
  const remove = jest.fn();
  const source: AppStateLike & { emit(s: string): void; remove: jest.Mock } = {
    currentState: initial,
    addEventListener: (_t, fn) => {
      cb = fn;
      return { remove };
    },
    emit(s: string) {
      source.currentState = s;
      cb?.(s);
    },
    remove,
  };
  return source;
}

type Props = {
  focused: boolean;
  games: Game[];
  accountCreatedAt: Date | null;
  gamesLoaded: boolean;
  blocked?: boolean;
  consumeOpen?: boolean;
};
let source = makeSource();
function Probe(p: Props) {
  useReviewOnOpen({ ...p, appStateSource: source });
  return null;
}

async function mount(p: Props) {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<Probe {...p} />);
  });
  return r;
}
async function rerender(r: TestRenderer.ReactTestRenderer, p: Props) {
  await act(async () => {
    r.update(<Probe {...p} />);
  });
}
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}
async function emit(s: string) {
  await act(async () => {
    source.emit(s);
  });
}

const base: Props = { focused: true, games: completed2, accountCreatedAt: created, gamesLoaded: true };

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  mockAsk.mockClear();
  source = makeSource();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('useReviewOnOpen', () => {
  it('calls maybeAskForReview("open") 3000 ms after Home is focused', async () => {
    await mount(base);
    await advance(2999);
    expect(mockAsk).not.toHaveBeenCalled();
    await advance(1);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(mockAsk).toHaveBeenCalledWith('open', { completedGames: 2, accountCreatedAt: created });
  });

  it('starts unfocused, then focuses: asks 3000 ms after the focus, not after mount', async () => {
    const r = await mount({ ...base, focused: false });
    await advance(10000);
    expect(mockAsk).not.toHaveBeenCalled();
    await rerender(r, base);
    await advance(2999);
    expect(mockAsk).not.toHaveBeenCalled();
    await advance(1);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('does not call it when unfocused before 3000 ms', async () => {
    const r = await mount(base);
    await advance(2000);
    await rerender(r, { ...base, focused: false });
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('does not call it when an active game had a buy-in 20 minutes ago', async () => {
    const g = game('active');
    g.transactions = [
      { id: 't', playerId: 'p', type: 'buyin', amount: 20, timestamp: new Date(NOW - 20 * 60_000) },
    ] as any;
    await mount({ ...base, games: [...completed2, g] });
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('calls it once per app open', async () => {
    const r = await mount(base);
    await advance(10000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    await rerender(r, { ...base, focused: false });
    await rerender(r, base);
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('blurring Home uses up the open; refocus does not prompt', async () => {
    const r = await mount(base);
    await advance(1000);
    await rerender(r, { ...base, focused: false });
    await rerender(r, base);
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('a resume while blurred (on a game) does not arm; Done -> Home does not prompt', async () => {
    const r = await mount(base);
    await rerender(r, { ...base, focused: false });
    await emit('background');
    await emit('active');
    await rerender(r, base);
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('a resume on a focused Home still arms the open', async () => {
    await mount(base);
    await advance(3000);
    mockAsk.mockClear();
    await emit('background');
    await emit('active');
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('waits for games to load', async () => {
    const r = await mount({ ...base, gamesLoaded: false });
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
    await rerender(r, base);
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('re-arms when the app returns to the foreground', async () => {
    await mount(base);
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    await emit('background');
    await emit('active');
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
  });

  it('does not re-arm on inactive → active', async () => {
    await mount(base);
    await advance(3000);
    await emit('inactive');
    await emit('active');
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('re-arms on background → inactive → active', async () => {
    await mount(base);
    await advance(3000);
    await emit('background');
    await emit('inactive');
    await emit('active');
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
  });

  it('cancels the timer when the app leaves active', async () => {
    await mount(base);
    await advance(1000);
    await emit('inactive');
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('waits for accountCreatedAt on a cold start', async () => {
    const r = await mount({ ...base, accountCreatedAt: null });
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
    await rerender(r, base);
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('reads the latest games at fire time', async () => {
    const r = await mount({ ...base, games: [game('completed')] });
    await advance(1000);
    await rerender(r, { ...base, games: [game('completed'), game('completed'), game('completed')] });
    await advance(2000);
    expect(mockAsk).toHaveBeenCalledWith('open', { completedGames: 3, accountCreatedAt: created });
  });

  it('clears the timer and listener on unmount', async () => {
    const r = await mount(base);
    await advance(1000);
    await act(async () => {
      r.unmount();
    });
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
    expect(source.remove).toHaveBeenCalled();
  });

  it('blocks review on the open that shows the ask, then asks on a later open', async () => {
    const r = await mount({ ...base, blocked: true });
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
    // the open was consumed: unblocking alone does not ask
    await rerender(r, { ...base, blocked: false });
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
    await emit('background');
    await emit('active');
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('reads blocked at fire time, not at arm time', async () => {
    const r = await mount({ ...base, blocked: true });
    await advance(1000);
    await rerender(r, { ...base, blocked: false });
    await advance(2000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('consumeOpen seen before the timer uses up the open even if released earlier', async () => {
    const r = await mount({ ...base, blocked: true, consumeOpen: true });
    await advance(1500);
    await rerender(r, { ...base, blocked: false, consumeOpen: false });
    await advance(5000);
    expect(mockAsk).not.toHaveBeenCalled();
    await emit('background');
    await emit('active');
    await advance(3000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });
});
