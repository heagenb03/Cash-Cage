import { isFirstGamePending, showEmptyGameSampleCard } from '@/utils/firstGame';
import type { Game } from '@/types/game';

const game = (status: Game['status']): Game => ({ id: status, status } as unknown as Game);

const base = {
  uid: 'u1' as string | null,
  games: [game('active')] as readonly Game[],
  loading: false,
  loadedUid: 'u1' as string | null,
  remoteSettled: true,
};

describe('isFirstGamePending', () => {
  it('is true for a loaded, settled uid with only active games', () => {
    expect(isFirstGamePending(base)).toBe(true);
    expect(isFirstGamePending({ ...base, games: [] })).toBe(true);
  });
  it('is false with a completed game among actives', () => {
    expect(isFirstGamePending({ ...base, games: [game('active'), game('completed')] })).toBe(false);
  });
  it('is false while loading', () => {
    expect(isFirstGamePending({ ...base, loading: true })).toBe(false);
  });
  it('is false when loadedUid is another uid', () => {
    expect(isFirstGamePending({ ...base, loadedUid: 'u2' })).toBe(false);
  });
  it('is false while remoteSettled is false, even with zero games', () => {
    expect(isFirstGamePending({ ...base, games: [], remoteSettled: false })).toBe(false);
  });
  it('is false when uid is null', () => {
    expect(isFirstGamePending({ ...base, uid: null, loadedUid: null })).toBe(false);
  });
});

describe('showEmptyGameSampleCard', () => {
  it('shows only when pending and the game has no players at all', () => {
    expect(showEmptyGameSampleCard(true, 0)).toBe(true);
    expect(showEmptyGameSampleCard(true, 3)).toBe(false);
    expect(showEmptyGameSampleCard(false, 0)).toBe(false);
  });
});
