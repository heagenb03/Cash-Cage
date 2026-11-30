import type { Game, PaymentCarrier } from '@/types/game';
import type { SavedPlayer } from '@/services/savedPlayersService';
import type { LinkReceipt } from '@/services/syncService';
import {
  LinkFlowDeps,
  linkButtonLabel,
  linkedMessage,
  offerMessage,
  olderGamesLabel,
  paymentConfirmMessage,
  performLink,
  performUndo,
  undoPaymentNotRestoredMessage,
} from '../linkFlow';
import { paymentWriteBackPatch } from '../paymentMethods';

const venmo = (h: string): PaymentCarrier => ({ methods: { venmo: h }, defaultMethod: 'venmo' });

function game(id: string, date: string, playerId: string, pay?: PaymentCarrier): Game {
  return {
    id,
    date: new Date(date),
    players: [{ id: playerId, name: 'Mike', ...pay }],
    transactions: [],
    status: 'completed',
  } as unknown as Game;
}

const saved = (over: Partial<SavedPlayer> = {}): SavedPlayer => ({ id: 's1', name: 'Mike', ...over });

function receipt(refs: { gameId: string; playerId: string }[]): LinkReceipt {
  return {
    savedPlayerId: 's1',
    changed: refs.map(ref => ({ ref, previous: undefined })),
    games: [],
  };
}

function makeDeps(opts: {
  receipt: LinkReceipt;
  games?: Game[];
  current?: SavedPlayer;
  confirm?: boolean;
}): jest.Mocked<LinkFlowDeps> {
  return {
    link: jest.fn(async () => opts.receipt),
    undo: jest.fn(async () => undefined),
    games: jest.fn(() => opts.games ?? []),
    getSaved: jest.fn(async () => opts.current),
    updateSaved: jest.fn(async () => undefined),
    confirmPayment: jest.fn(async () => opts.confirm ?? true),
  } as unknown as jest.Mocked<LinkFlowDeps>;
}

const refA = { gameId: 'g1', playerId: 'p1' };
const refB = { gameId: 'g2', playerId: 'p2' };
const games = [
  game('g1', '2026-01-01', 'p1', venmo('@old')),
  game('g2', '2026-02-01', 'p2', venmo('@new')),
];

describe('performLink', () => {
  it('counts linked games from the receipt, not the request', async () => {
    const deps = makeDeps({ receipt: receipt([refA]), games });
    const out = await performLink(deps, saved(), [refA, refB]);
    expect(out.linkedGames).toBe(1);
    expect(deps.link).toHaveBeenCalledWith('s1', [refA, refB]);
  });

  it('writes the latest payment silently when the saved player has none', async () => {
    const deps = makeDeps({ receipt: receipt([refA, refB]), games });
    const out = await performLink(deps, saved(), [refA, refB]);
    expect(deps.confirmPayment).not.toHaveBeenCalled();
    expect(deps.updateSaved).toHaveBeenCalledWith('s1', paymentWriteBackPatch(venmo('@new')));
    expect(out.paymentBefore).toEqual({});
    expect(out.paymentWritten).toEqual(venmo('@new'));
  });

  it('asks before replacing a different payment; yes writes', async () => {
    const deps = makeDeps({ receipt: receipt([refA, refB]), games, confirm: true });
    const out = await performLink(deps, saved(venmo('@mine')), [refA, refB]);
    expect(deps.confirmPayment).toHaveBeenCalledWith('Mike');
    expect(deps.updateSaved).toHaveBeenCalledWith('s1', venmo('@new'));
    expect(out.paymentBefore).toEqual(venmo('@mine'));
    expect(out.paymentWritten).toEqual(venmo('@new'));
  });

  it('asks before replacing a different payment; no skips', async () => {
    const deps = makeDeps({ receipt: receipt([refA, refB]), games, confirm: false });
    const out = await performLink(deps, saved(venmo('@mine')), [refA, refB]);
    expect(deps.updateSaved).not.toHaveBeenCalled();
    expect(out.paymentWritten).toBeUndefined();
  });

  it('does nothing for the same payment', async () => {
    const deps = makeDeps({ receipt: receipt([refB]), games });
    const out = await performLink(deps, saved(venmo('@new')), [refB]);
    expect(deps.confirmPayment).not.toHaveBeenCalled();
    expect(deps.updateSaved).not.toHaveBeenCalled();
    expect(out.paymentWritten).toBeUndefined();
  });

  it('does nothing when no entry has a payment', async () => {
    const bare = [game('g1', '2026-01-01', 'p1')];
    const deps = makeDeps({ receipt: receipt([refA]), games: bare });
    await performLink(deps, saved(), [refA]);
    expect(deps.confirmPayment).not.toHaveBeenCalled();
    expect(deps.updateSaved).not.toHaveBeenCalled();
  });

  it('does nothing when the receipt changed nothing', async () => {
    const deps = makeDeps({ receipt: receipt([]), games });
    const out = await performLink(deps, saved(), [refA, refB]);
    expect(out.linkedGames).toBe(0);
    expect(deps.confirmPayment).not.toHaveBeenCalled();
    expect(deps.updateSaved).not.toHaveBeenCalled();
  });
});

describe('performLink with a stale saved snapshot', () => {
  it('reads the current saved player for the payment decision and paymentBefore', async () => {
    // The caller's row snapshot has no payment; storage already holds Venmo.
    const deps = makeDeps({
      receipt: receipt([refA, refB]),
      games: [
        game('g1', '2026-01-01', 'p1', venmo('@old')),
        game('g2', '2026-02-01', 'p2', { methods: { paypal: 'p@x.com' }, defaultMethod: 'paypal' }),
      ],
      current: saved(venmo('@mine')),
      confirm: true,
    });
    const out = await performLink(deps, saved(), [refA, refB]);
    expect(deps.getSaved).toHaveBeenCalledWith('s1');
    expect(deps.confirmPayment).toHaveBeenCalledWith('Mike');
    expect(out.paymentBefore).toEqual(venmo('@mine'));
    expect(out.paymentWritten).toEqual({ methods: { paypal: 'p@x.com' }, defaultMethod: 'paypal' });

    // Undo restores the fresh Venmo, not an empty payment.
    const undoDeps = makeDeps({ receipt: receipt([refA]), current: saved(out.paymentWritten) });
    await performUndo(undoDeps, out);
    expect(undoDeps.updateSaved).toHaveBeenCalledWith('s1', venmo('@mine'));
  });

  it('falls back to the passed player when the saved player is gone', async () => {
    const deps = makeDeps({ receipt: receipt([refA, refB]), games, current: undefined });
    const out = await performLink(deps, saved(), [refA, refB]);
    expect(deps.confirmPayment).not.toHaveBeenCalled();
    expect(out.paymentBefore).toEqual({});
  });

  it('skips the payment step when the saved player read fails, instead of trusting the snapshot', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const deps = makeDeps({ receipt: receipt([refA, refB]), games });
    deps.getSaved.mockRejectedValue(new Error('read failed'));
    const out = await performLink(deps, saved(), [refA, refB]);
    expect(out.linkedGames).toBe(2);
    expect(deps.confirmPayment).not.toHaveBeenCalled();
    expect(deps.updateSaved).not.toHaveBeenCalled();
    expect(out.paymentWritten).toBeUndefined();
    warn.mockRestore();
  });
});

describe('performUndo', () => {
  const rec = receipt([refA]);

  it('undoes the link and restores the payment when untouched since', async () => {
    const deps = makeDeps({ receipt: rec, current: saved(venmo('@new')) });
    const res = await performUndo(deps, {
      receipt: rec, linkedGames: 1, paymentBefore: venmo('@mine'), paymentWritten: venmo('@new'),
    });
    expect(res).toEqual({ paymentRestoreFailed: false });
    expect(deps.undo).toHaveBeenCalledWith(rec);
    expect(deps.updateSaved).toHaveBeenCalledWith('s1', venmo('@mine'));
  });

  it('clears the payment when there was none before', async () => {
    const deps = makeDeps({ receipt: rec, current: saved(venmo('@new')) });
    await performUndo(deps, {
      receipt: rec, linkedGames: 1, paymentBefore: {}, paymentWritten: venmo('@new'),
    });
    expect(deps.updateSaved).toHaveBeenCalledWith('s1', { methods: {} });
  });

  it('leaves the payment alone when it changed since the link', async () => {
    const deps = makeDeps({ receipt: rec, current: saved(venmo('@edited')) });
    await performUndo(deps, {
      receipt: rec, linkedGames: 1, paymentBefore: {}, paymentWritten: venmo('@new'),
    });
    expect(deps.undo).toHaveBeenCalledWith(rec);
    expect(deps.updateSaved).not.toHaveBeenCalled();
  });

  it('skips payment work when none was written, or the player is gone', async () => {
    const d1 = makeDeps({ receipt: rec, current: saved() });
    await performUndo(d1, { receipt: rec, linkedGames: 1, paymentBefore: undefined, paymentWritten: undefined });
    expect(d1.getSaved).not.toHaveBeenCalled();
    expect(d1.updateSaved).not.toHaveBeenCalled();
    const d2 = makeDeps({ receipt: rec, current: undefined });
    await performUndo(d2, { receipt: rec, linkedGames: 1, paymentBefore: {}, paymentWritten: venmo('@new') });
    expect(d2.updateSaved).not.toHaveBeenCalled();
  });

  it('still resolves after undoing when the saved player read fails, leaving the payment alone', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const deps = makeDeps({ receipt: rec });
    deps.getSaved.mockRejectedValue(new Error('read failed'));
    await expect(
      performUndo(deps, { receipt: rec, linkedGames: 1, paymentBefore: {}, paymentWritten: venmo('@new') }),
    ).resolves.toEqual({ paymentRestoreFailed: true });
    expect(deps.undo).toHaveBeenCalledWith(rec);
    expect(deps.updateSaved).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('copy', () => {
  it('builds the exact strings', () => {
    expect(offerMessage('Mike', 1)).toBe('Mike has 1 past game. Link it?');
    expect(offerMessage('Mike', 12)).toBe('Mike has 12 past games. Link them?');
    expect(linkedMessage('Mike', 3)).toBe('Linked 3 games to Mike.');
    expect(linkedMessage('Mike', 1)).toBe('Linked 1 game to Mike.');
    expect(linkButtonLabel(1)).toBe('Link 1 game');
    expect(linkButtonLabel(5)).toBe('Link 5 games');
    expect(olderGamesLabel(4)).toBe('+4 older games');
    expect(olderGamesLabel(1)).toBe('+1 older game');
    expect(paymentConfirmMessage('Mike')).toBe("Use Mike's payment from their last linked game?");
    expect(offerMessage('Mike', 1)).toBe('Mike has 1 past game. Link it?');
    expect(linkedMessage('Mike', 1)).toBe('Linked 1 game to Mike.');
    expect(olderGamesLabel(1)).toBe('+1 older game');
    expect(undoPaymentNotRestoredMessage('Mike')).toBe(
      "Unlinked Mike's games, but their saved payment could not be put back.",
    );
  });
});
