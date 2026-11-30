import React from 'react';
import { Alert } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockSheet = jest.fn((_props: any) => null);
jest.mock('@/components/LinkPastGamesSheet', () => ({
  __esModule: true,
  default: (props: any) => {
    mockSheet(props);
    return null;
  },
}));

const mockGame = {
  games: [] as any[],
  loading: false,
  remoteSettled: true,
  linkPastEntries: jest.fn(),
  undoLinkPastEntries: jest.fn(),
};
jest.mock('@/contexts/GameContext', () => ({ useGame: () => mockGame }));
const mockAuth = { isPro: true };
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('@/contexts/CurrencyContext', () => ({ useCurrency: () => ({ currency: 'USD' }) }));

const mockSaved = {
  list: [] as any[],
  merged: true,
  update: jest.fn(),
};
jest.mock('@/services/savedPlayersService', () => ({
  getSavedPlayers: jest.fn(async () => mockSaved.list),
  getSavedPlayerById: jest.fn(async (_u: string, id: string) =>
    mockSaved.list.find(p => p.id === id)),
  hasMergedRemote: jest.fn(() => mockSaved.merged),
  updateSavedPlayer: (...a: any[]) => mockSaved.update(...a),
}));

import { useLinkPastGames, type UseLinkPastGames } from '../useLinkPastGames';
import { getSavedPlayerById } from '@/services/savedPlayersService';
import { paymentConfirmMessage, undoPaymentNotRestoredMessage } from '@/utils/linkFlow';

const mike = { id: 'sp_mike', name: 'Mike' };

const game = (id: string, date: string, players: any[]) => ({
  id,
  name: `Game ${id}`,
  date: new Date(date),
  createdAt: new Date(date),
  status: 'completed',
  players,
  transactions: [],
});

const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
const lastAlert = () => alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
const press = async (buttons: any[] | undefined, text: string) => {
  const b = buttons?.find(x => x.text === text);
  expect(b).toBeDefined();
  await act(async () => {
    await b.onPress?.();
  });
};
const flush = async () => {
  await act(async () => {
    await new Promise(r => setTimeout(r, 0));
  });
};
const lastSheetProps = () => mockSheet.mock.calls[mockSheet.mock.calls.length - 1][0];

let hook!: UseLinkPastGames;
const onSavedChanged = jest.fn();
function Probe() {
  hook = useLinkPastGames('uid1', { onSavedChanged });
  return hook.sheet;
}
const mount = async () => {
  await act(async () => {
    TestRenderer.create(<Probe />);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  alertSpy.mockImplementation(() => {});
  mockAuth.isPro = true;
  mockGame.loading = false;
  mockGame.remoteSettled = true;
  mockSaved.list = [mike];
  mockSaved.merged = true;
  mockSaved.update.mockResolvedValue(true);
  mockGame.games = [
    game('g1', '2026-01-01', [{ id: 'a', name: 'Mike' }]),
    game('g2', '2026-02-01', [{ id: 'b', name: ' mike ' }]),
    game('g3', '2026-03-01', [{ id: 'c', name: 'Sam' }]),
  ];
  mockGame.linkPastEntries.mockImplementation(async (_id: string, refs: any[]) => ({
    savedPlayerId: 'sp_mike',
    changed: refs.map(ref => ({ ref, previous: undefined })),
    games: [],
  }));
  mockGame.undoLinkPastEntries.mockResolvedValue(2);
});

describe('useLinkPastGames offer', () => {
  it('is skipped silently while remoteSettled is false', async () => {
    mockGame.remoteSettled = false;
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('is skipped while games are loading', async () => {
    mockGame.loading = true;
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('is skipped when no group matches', async () => {
    await mount();
    hook.offerAfterSave({ id: 'sp_x', name: 'Nobody' }, { allowChoose: true });
    await flush();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('counts distinct games, with the exact copy', async () => {
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    const [title, message, buttons] = lastAlert() as any;
    expect(title).toBe('Link past games?');
    expect(message).toBe('Mike has 2 past games. Link them?');
    expect(buttons.map((b: any) => b.text)).toEqual(['Not now', 'Choose…', 'Link']);
  });

  it('counts games the free history limit hides', async () => {
    // 12 completed games for a free host: only the newest 10 are visible.
    const many = Array.from({ length: 12 }, (_, i) =>
      game(`h${i}`, new Date(2026, 0, 1 + i).toISOString(), [{ id: `p${i}`, name: 'Mike' }]),
    );
    mockGame.games = many;
    mockAuth.isPro = false;
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    expect((lastAlert() as any)[1]).toBe('Mike has 12 past games. Link them?');
  });

  it('omits Choose… when allowChoose is false', async () => {
    await mount();
    hook.offerAfterSave(mike, { allowChoose: false });
    await flush();
    expect((lastAlert() as any)[2].map((b: any) => b.text)).toEqual(['Not now', 'Link']);
  });

  it('Link links every matching ref, then shows Games linked; Undo undoes', async () => {
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    await press((lastAlert() as any)[2], 'Link');
    expect(mockGame.linkPastEntries).toHaveBeenCalledTimes(1);
    const [id, refs, living] = mockGame.linkPastEntries.mock.calls[0];
    expect(id).toBe('sp_mike');
    expect(refs).toHaveLength(2);
    expect(refs).toEqual(
      expect.arrayContaining([
        { gameId: 'g1', playerId: 'a' },
        { gameId: 'g2', playerId: 'b' },
      ]),
    );
    expect(living).toEqual(new Set(['sp_mike']));
    const [title, message, buttons] = lastAlert() as any;
    expect(title).toBe('Games linked');
    expect(message).toBe('Linked 2 games to Mike.');
    await press(buttons, 'Undo');
    expect(mockGame.undoLinkPastEntries).toHaveBeenCalledTimes(1);
  });

  it('shows no Games linked alert when nothing was written', async () => {
    mockGame.linkPastEntries.mockResolvedValue({ savedPlayerId: 'sp_mike', changed: [], games: [] });
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    const before = alertSpy.mock.calls.length;
    await press((lastAlert() as any)[2], 'Link');
    expect(alertSpy.mock.calls.length).toBe(before);
  });

  it('with the saved pool unmerged, an orphan-only group gives no offer', async () => {
    mockSaved.merged = false;
    mockGame.games = [
      game('g1', '2026-01-01', [{ id: 'a', name: 'Mike', savedPlayerId: 'sp_gone' }]),
    ];
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('with the pool merged, an orphan-only group does offer', async () => {
    mockGame.games = [
      game('g1', '2026-01-01', [{ id: 'a', name: 'Mike', savedPlayerId: 'sp_gone' }]),
    ];
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    expect((lastAlert() as any)[1]).toBe('Mike has 1 past game. Link it?');
  });
});

describe('useLinkPastGames openPicker', () => {
  it('shows Games still loading while remoteSettled is false', async () => {
    mockGame.remoteSettled = false;
    await mount();
    hook.openPicker(mike);
    await flush();
    expect(alertSpy).toHaveBeenCalledWith('Games still loading', 'Try again in a moment.');
    expect(lastSheetProps().visible).toBe(false);
  });

  it('opens the sheet with the matching group first', async () => {
    mockGame.games.push(
      game('g4', '2026-04-01', [{ id: 'd', name: 'Sam' }, { id: 'e', name: 'Sam' }]),
      game('g5', '2026-05-01', [{ id: 'f', name: 'Sam' }]),
    );
    await mount();
    hook.openPicker(mike);
    await flush();
    const props = lastSheetProps();
    expect(props.visible).toBe(true);
    expect(props.targetName).toBe('Mike');
    expect(props.groups[0].key).toBe('mike');
  });

  it('sheet onConfirm links the chosen refs and closes the sheet', async () => {
    await mount();
    hook.openPicker(mike);
    await flush();
    await act(async () => {
      await lastSheetProps().onConfirm([{ gameId: 'g1', playerId: 'a' }]);
    });
    expect(mockGame.linkPastEntries).toHaveBeenCalledWith(
      'sp_mike',
      [{ gameId: 'g1', playerId: 'a' }],
      expect.any(Set),
    );
    expect(lastSheetProps().visible).toBe(false);
  });
});

describe('useLinkPastGames failures', () => {
  it('shows the error alert when linkPastEntries itself fails', async () => {
    mockGame.linkPastEntries.mockRejectedValue(new Error('boom'));
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    await press((lastAlert() as any)[2], 'Link');
    expect(lastAlert()).toEqual(['Error', 'Could not link games. Please try again.']);
  });

  it('a failing saved-payment write still shows Games linked with the count', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockGame.games = [
      game('g1', '2026-01-01', [
        { id: 'a', name: 'Mike', methods: { venmo: '@mike' }, defaultMethod: 'venmo' },
      ]),
    ];
    mockSaved.update.mockRejectedValue(new Error('disk full'));
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    await press((lastAlert() as any)[2], 'Link');
    expect(mockSaved.update).toHaveBeenCalled();
    const [title, message] = lastAlert() as any;
    expect(title).toBe('Games linked');
    expect(message).toBe('Linked 1 game to Mike.');
    warn.mockRestore();
  });

  it('decides the payment from the stored saved player, not the caller snapshot', async () => {
    mikeWithVenmo();
    // Stored Mike already has a different payment; the snapshot passed in has none.
    mockSaved.list = [{ ...mike, methods: { venmo: '@stored' }, defaultMethod: 'venmo' }];
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    await press((lastAlert() as any)[2], 'Link');
    const [title, message] = lastAlert() as any;
    expect(title).toBe('Update saved payment?');
    expect(message).toBe(paymentConfirmMessage('Mike'));
  });

  const mikeWithVenmo = () => {
    mockGame.games = [
      game('g1', '2026-01-01', [
        { id: 'a', name: 'Mike', methods: { venmo: '@mike' }, defaultMethod: 'venmo' },
      ]),
    ];
  };

  it('a failing saved-player read after linking still shows Games linked with Undo', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mikeWithVenmo();
    (getSavedPlayerById as jest.Mock).mockRejectedValueOnce(new Error('read failed'));
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    await press((lastAlert() as any)[2], 'Link');
    expect(getSavedPlayerById).toHaveBeenCalled();
    // The read failed, so the stale snapshot must not decide the payment write-back.
    expect(mockSaved.update).not.toHaveBeenCalled();
    const [title, message, buttons] = lastAlert() as any;
    expect(title).toBe('Games linked');
    expect(message).toBe('Linked 1 game to Mike.');
    expect(buttons.map((b: any) => b.text)).toEqual(['Undo', 'OK']);
    warn.mockRestore();
  });

  it('a failing saved-player read during Undo undoes, then says the payment was not put back', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mikeWithVenmo();
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    await press((lastAlert() as any)[2], 'Link');
    expect(mockSaved.update).toHaveBeenCalled();
    const [title, , buttons] = lastAlert() as any;
    expect(title).toBe('Games linked');
    (getSavedPlayerById as jest.Mock).mockRejectedValueOnce(new Error('read failed'));
    const readsBefore = (getSavedPlayerById as jest.Mock).mock.calls.length;
    await press(buttons, 'Undo');
    await flush();
    expect(mockGame.undoLinkPastEntries).toHaveBeenCalledTimes(1);
    expect((getSavedPlayerById as jest.Mock).mock.calls.length).toBe(readsBefore + 1);
    expect(lastAlert()).toEqual(['Link undone', undoPaymentNotRestoredMessage('Mike')]);
    expect(onSavedChanged).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('useLinkPastGames re-reads at confirm', () => {
  it('passes the saved list read at confirm, not the one from when the offer opened', async () => {
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    // Another saved player appears between the offer and the tap.
    mockSaved.list = [mike, { id: 'sp_sam', name: 'Sam' }];
    await press((lastAlert() as any)[2], 'Link');
    const living = mockGame.linkPastEntries.mock.calls[0][2];
    expect(living).toEqual(new Set(['sp_mike', 'sp_sam']));
  });
});

describe('useLinkPastGames onSavedChanged', () => {
  it('fires after a link that wrote games and after an undo', async () => {
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    await press((lastAlert() as any)[2], 'Link');
    expect(onSavedChanged).toHaveBeenCalledTimes(1);
    await press((lastAlert() as any)[2], 'Undo');
    expect(onSavedChanged).toHaveBeenCalledTimes(2);
  });

  it('does not fire when nothing was written', async () => {
    mockGame.linkPastEntries.mockResolvedValue({ savedPlayerId: 'sp_mike', changed: [], games: [] });
    await mount();
    hook.offerAfterSave(mike, { allowChoose: true });
    await flush();
    await press((lastAlert() as any)[2], 'Link');
    expect(onSavedChanged).not.toHaveBeenCalled();
  });
});
