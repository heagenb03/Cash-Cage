import { GameService } from '../gameService';
import { defaultGameName } from '@/utils/gameName';
import { Game, PlayerBalance, SettlementResult } from '@/types/game';

function createTestGame(overrides: Partial<Game> = {}): Game {
  return {
    id: 'game_test',
    name: 'Test Game',
    date: new Date('2025-01-01'),
    status: 'active',
    players: [],
    transactions: [],
    createdAt: new Date('2025-01-01'),
    ...overrides,
  };
}

// ---- createGame ----

describe('GameService.createGame', () => {
  it('createGame names an unnamed game by its date and keeps a given name', () => {
    const g = GameService.createGame(undefined);
    expect(g.name).toBe(defaultGameName(g.date));
    expect(GameService.createGame('Poker').name).toBe('Poker');
  });

  it('createGame suffixes an unnamed game whose date name is taken', () => {
    const first = GameService.createGame(undefined);
    const second = GameService.createGame(undefined, { takenNames: [first.name] });
    expect(second.name).toBe(`${first.name} (2)`);
  });

  it('createGame keeps a given name even when taken', () => {
    expect(GameService.createGame('Poker', { takenNames: ['Poker'] }).name).toBe('Poker');
  });

  it('createGame stamps the given currency', () => {
    const game = GameService.createGame('Test', { currency: 'EUR' });
    expect(game.currency).toBe('EUR');
  });

  it('createGame without a currency leaves it unset', () => {
    const game = GameService.createGame('Test');
    expect('currency' in game).toBe(false);
  });

  it('creates a game with the given name', () => {
    const game = GameService.createGame('Friday Night Poker');
    expect(game.name).toBe('Friday Night Poker');
  });

  it('creates a game with active status', () => {
    const game = GameService.createGame('Test');
    expect(game.status).toBe('active');
  });

  it('creates a game with empty players and transactions', () => {
    const game = GameService.createGame('Test');
    expect(game.players).toEqual([]);
    expect(game.transactions).toEqual([]);
  });

  it('generates a unique id starting with game_', () => {
    const game = GameService.createGame('Test');
    expect(game.id).toMatch(/^game_/);
  });

  it('sets date and createdAt', () => {
    const game = GameService.createGame('Test');
    expect(game.date).toBeInstanceOf(Date);
    expect(game.createdAt).toBeInstanceOf(Date);
  });

  it('leaves cashUnit and settlementMode undefined when no defaults are given', () => {
    const game = GameService.createGame('Test');
    expect(game.cashUnit).toBeUndefined();
    expect(game.settlementMode).toBeUndefined();
  });

  it('seeds cashUnit from defaults when provided', () => {
    const game = GameService.createGame('Test', { cashUnit: 0 });
    expect(game.cashUnit).toBe(0);
  });

  it('seeds settlementMode from defaults when provided', () => {
    const game = GameService.createGame('Test', { settlementMode: 'banker' });
    expect(game.settlementMode).toBe('banker');
  });

  it('seeds imbalanceTolerance from defaults when provided', () => {
    const game = GameService.createGame('Test', { tolerance: 5 });
    expect(game.imbalanceTolerance).toBe(5);
  });

  it('seeds imbalanceTolerance of 0 (Exact) from defaults', () => {
    const game = GameService.createGame('Test', { tolerance: 0 });
    expect(game.imbalanceTolerance).toBe(0);
  });

  it('leaves imbalanceTolerance undefined when no tolerance default is given', () => {
    const game = GameService.createGame('Test', { cashUnit: 5 });
    expect(game.imbalanceTolerance).toBeUndefined();
  });

  it('ignores undefined fields inside defaults', () => {
    const game = GameService.createGame('Test', { cashUnit: undefined, settlementMode: undefined });
    expect(game.cashUnit).toBeUndefined();
    expect(game.settlementMode).toBeUndefined();
  });

  it('stamps defaultBuyIn when a buy-in default is given', () => {
    const game = GameService.createGame('Test', { buyIn: 20 });
    expect(game.defaultBuyIn).toBe(20);
  });

  it('leaves defaultBuyIn undefined when the buy-in default is 0 (off)', () => {
    const game = GameService.createGame('Test', { buyIn: 0 });
    expect(game.defaultBuyIn).toBeUndefined();
  });

  it('leaves defaultBuyIn undefined when no buy-in default is given', () => {
    const game = GameService.createGame('Test', { tolerance: 5 });
    expect(game.defaultBuyIn).toBeUndefined();
  });
});

// ---- addPlayer ----

describe('GameService.addPlayer', () => {
  it('adds a player to the game', () => {
    const game = createTestGame();
    GameService.addPlayer(game, 'Alice');
    expect(game.players).toHaveLength(1);
  });

  it('returns a player with the correct name', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Bob');
    expect(player.name).toBe('Bob');
  });

  it('generates a unique player id starting with player_', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    expect(player.id).toMatch(/^player_/);
  });

  it('leaves completedAt undefined for new players', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    expect(player.completedAt).toBeUndefined();
  });
});

// ---- removePlayer ----

describe('GameService.removePlayer', () => {
  it('removes the player from the game', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    GameService.removePlayer(game, player.id);
    expect(game.players).toHaveLength(0);
  });

  it('removes transactions belonging to the removed player', () => {
    const game = createTestGame();
    const alice = GameService.addPlayer(game, 'Alice');
    const bob = GameService.addPlayer(game, 'Bob');
    GameService.addTransaction(game, alice.id, 'buyin', 100);
    GameService.addTransaction(game, bob.id, 'buyin', 50);

    GameService.removePlayer(game, alice.id);
    expect(game.transactions).toHaveLength(1);
    expect(game.transactions[0].playerId).toBe(bob.id);
  });

  it('clears settlement cache on completed game', () => {
    const game = createTestGame({ status: 'completed' });
    const player = GameService.addPlayer(game, 'Alice');
    game.cachedSettlements = { settlements: [], algorithm: 'test', source: 'client', generatedAt: '' };
    game.transactionHash = 'abc';

    GameService.removePlayer(game, player.id);
    expect(game.cachedSettlements).toBeUndefined();
    expect(game.transactionHash).toBeUndefined();
  });

  it('does not clear cache on active game', () => {
    const game = createTestGame({ status: 'active' });
    const player = GameService.addPlayer(game, 'Alice');
    game.cachedSettlements = { settlements: [], algorithm: 'test', source: 'client', generatedAt: '' };
    game.transactionHash = 'abc';

    GameService.removePlayer(game, player.id);
    expect(game.cachedSettlements).toBeDefined();
  });

  it('keeps banker mode and clears only the banker id when the banker is removed', () => {
    const game = createTestGame({ status: 'active' });
    const banker = GameService.addPlayer(game, 'Bank');
    game.settlementMode = 'banker';
    game.bankerPlayerId = banker.id;
    game.cachedSettlements = { settlements: [], algorithm: 'test', source: 'client', generatedAt: '' };
    game.transactionHash = 'abc';

    GameService.removePlayer(game, banker.id);

    // The MODE is the host's choice and survives; only the dangling id is dropped.
    // Completion is then blocked by validateSettlements until a new banker is picked.
    expect(game.settlementMode).toBe('banker');
    expect(game.bankerPlayerId).toBeUndefined();
    expect(game.cachedSettlements).toBeUndefined();
    expect(game.transactionHash).toBeUndefined();
  });

  it('leaves banker mode untouched when the removed player is not the banker', () => {
    const game = createTestGame({ status: 'active' });
    const banker = GameService.addPlayer(game, 'Bank');
    const other = GameService.addPlayer(game, 'Alice');
    game.settlementMode = 'banker';
    game.bankerPlayerId = banker.id;

    GameService.removePlayer(game, other.id);

    expect(game.settlementMode).toBe('banker');
    expect(game.bankerPlayerId).toBe(banker.id);
  });
});

// ---- setPlayerTransactionTotal ----

describe('GameService.setPlayerTransactionTotal', () => {
  it('replaces existing transaction of the same type', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    GameService.addTransaction(game, player.id, 'buyin', 50);

    GameService.setPlayerTransactionTotal(game, player.id, 'buyin', 100);
    const buyins = game.transactions.filter(
      t => t.playerId === player.id && t.type === 'buyin'
    );
    expect(buyins).toHaveLength(1);
    expect(buyins[0].amount).toBe(100);
  });

  it('removes transaction when amount is zero', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    GameService.addTransaction(game, player.id, 'buyin', 50);

    const result = GameService.setPlayerTransactionTotal(game, player.id, 'buyin', 0);
    expect(result).toBeNull();
    const buyins = game.transactions.filter(
      t => t.playerId === player.id && t.type === 'buyin'
    );
    expect(buyins).toHaveLength(0);
  });

  it('removes transaction when amount is negative', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    GameService.addTransaction(game, player.id, 'buyin', 50);

    const result = GameService.setPlayerTransactionTotal(game, player.id, 'buyin', -10);
    expect(result).toBeNull();
  });

  it('clears settlement cache on completed game', () => {
    const game = createTestGame({ status: 'completed' });
    const player = GameService.addPlayer(game, 'Alice');
    game.cachedSettlements = { settlements: [], algorithm: 'test', source: 'client', generatedAt: '' };
    game.transactionHash = 'abc';

    GameService.setPlayerTransactionTotal(game, player.id, 'buyin', 100);
    expect(game.cachedSettlements).toBeUndefined();
  });

  it('does not affect transactions of other players', () => {
    const game = createTestGame();
    const alice = GameService.addPlayer(game, 'Alice');
    const bob = GameService.addPlayer(game, 'Bob');
    GameService.addTransaction(game, alice.id, 'buyin', 50);
    GameService.addTransaction(game, bob.id, 'buyin', 75);

    GameService.setPlayerTransactionTotal(game, alice.id, 'buyin', 100);
    const bobBuyins = game.transactions.filter(
      t => t.playerId === bob.id && t.type === 'buyin'
    );
    expect(bobBuyins).toHaveLength(1);
    expect(bobBuyins[0].amount).toBe(75);
  });
});

// ---- calculateBalances ----

describe('GameService.calculateBalances', () => {
  it('returns zero balances for players with no transactions', () => {
    const game = createTestGame();
    GameService.addPlayer(game, 'Alice');

    const balances = GameService.calculateBalances(game);
    expect(balances).toHaveLength(1);
    expect(balances[0].totalBuyins).toBe(0);
    expect(balances[0].totalCashouts).toBe(0);
    expect(balances[0].netBalance).toBe(0);
  });

  it('calculates negative net balance for buyins only', () => {
    const game = createTestGame();
    const alice = GameService.addPlayer(game, 'Alice');
    GameService.addTransaction(game, alice.id, 'buyin', 100);

    const balances = GameService.calculateBalances(game);
    expect(balances[0].totalBuyins).toBe(100);
    expect(balances[0].totalCashouts).toBe(0);
    expect(balances[0].netBalance).toBe(-100);
  });

  it('calculates net balance as cashouts minus buyins', () => {
    const game = createTestGame();
    const alice = GameService.addPlayer(game, 'Alice');
    GameService.addTransaction(game, alice.id, 'buyin', 100);
    GameService.addTransaction(game, alice.id, 'cashout', 150);

    const balances = GameService.calculateBalances(game);
    expect(balances[0].totalBuyins).toBe(100);
    expect(balances[0].totalCashouts).toBe(150);
    expect(balances[0].netBalance).toBe(50);
  });

  it('handles multiple players', () => {
    const game = createTestGame();
    const alice = GameService.addPlayer(game, 'Alice');
    const bob = GameService.addPlayer(game, 'Bob');
    GameService.addTransaction(game, alice.id, 'buyin', 100);
    GameService.addTransaction(game, alice.id, 'cashout', 60);
    GameService.addTransaction(game, bob.id, 'buyin', 100);
    GameService.addTransaction(game, bob.id, 'cashout', 140);

    const balances = GameService.calculateBalances(game);
    const aliceBalance = balances.find(b => b.playerName === 'Alice')!;
    const bobBalance = balances.find(b => b.playerName === 'Bob')!;

    expect(aliceBalance.netBalance).toBe(-40);
    expect(bobBalance.netBalance).toBe(40);
  });

  it('ignores transactions for non-existent players', () => {
    const game = createTestGame({
      transactions: [
        {
          id: 'txn_orphan',
          playerId: 'nonexistent',
          type: 'buyin',
          amount: 999,
          timestamp: new Date(),
        },
      ],
    });
    GameService.addPlayer(game, 'Alice');

    const balances = GameService.calculateBalances(game);
    expect(balances).toHaveLength(1);
    expect(balances[0].totalBuyins).toBe(0);
  });
});

// ---- completeGame ----

describe('GameService.completeGame', () => {
  it('sets status to completed', () => {
    const game = createTestGame();
    GameService.completeGame(game);
    expect(game.status).toBe('completed');
  });

  it('does not add extra properties to the game', () => {
    const game = createTestGame();
    const keysBefore = Object.keys(game);
    GameService.completeGame(game);
    // status is updated in-place; the only new key is the activity log
    expect(Object.keys(game)).toEqual([...keysBefore, 'activity']);
  });

  it('does not log game_completed again for an already-completed game', () => {
    const game = createTestGame();
    GameService.completeGame(game);
    GameService.completeGame(game);
    const completed = (game.activity ?? []).filter(e => e.kind === 'game_completed');
    expect(completed).toHaveLength(1);
  });
});

// ---- reopenGame ----

describe('GameService.reopenGame', () => {
  it('sets status back to active', () => {
    const game = createTestGame({ status: 'completed' });
    GameService.reopenGame(game);
    expect(game.status).toBe('active');
  });

  it('clears cached settlements and hash so the next completion re-solves', () => {
    const game = createTestGame({
      status: 'completed',
      cachedSettlements: {
        settlements: [],
        algorithm: 'server-milp-v1',
        source: 'server',
        generatedAt: '2026-07-17T00:00:00Z',
      } as SettlementResult,
      transactionHash: 'abc123',
    });
    GameService.reopenGame(game);
    expect(game.cachedSettlements).toBeUndefined();
    expect(game.transactionHash).toBeUndefined();
  });

  it('clears statsCounted so re-completion re-counts the corrected values', () => {
    const game = createTestGame({ status: 'completed', statsCounted: true });
    GameService.reopenGame(game);
    expect(game.statsCounted).toBe(false);
  });

  it('reopenGame sets reopened and keeps it', () => {
    const game = createTestGame({ status: 'completed', statsCounted: true });
    GameService.reopenGame(game);
    expect(game.reopened).toBe(true);
    expect(game.status).toBe('active');
    expect(game.statsCounted).toBe(false);
  });

  it('clears statsCounted even when it was never set (stays falsy, no throw)', () => {
    const game = createTestGame({ status: 'completed' });
    GameService.reopenGame(game);
    expect(game.statsCounted).toBe(false);
  });
});

// ---- generateGameSummary ----

describe('GameService.generateGameSummary', () => {
  it('returns a summary with balances, settlements, and totalPot', () => {
    const game = createTestGame();
    const alice = GameService.addPlayer(game, 'Alice');
    const bob = GameService.addPlayer(game, 'Bob');
    GameService.addTransaction(game, alice.id, 'buyin', 100);
    GameService.addTransaction(game, bob.id, 'buyin', 100);
    GameService.addTransaction(game, alice.id, 'cashout', 60);
    GameService.addTransaction(game, bob.id, 'cashout', 140);

    const summary = GameService.generateGameSummary(game);
    expect(summary.game).toBe(game);
    expect(summary.balances).toHaveLength(2);
    expect(summary.totalPot).toBe(200);
    expect(summary.settlements.length).toBeGreaterThan(0);
    expect(summary.settlementMeta.algorithm).toBe('client-greedy-v1');
    expect(summary.settlementMeta.source).toBe('client');
  });
});

// ---- markPlayerAsCompleted / markPlayerAsActive ----

describe('GameService.markPlayerAsCompleted', () => {
  it('sets completedAt on the player', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    GameService.markPlayerAsCompleted(game, player.id);
    expect(game.players[0].completedAt).toBeInstanceOf(Date);
  });

  it('clears settlement cache on completed game', () => {
    const game = createTestGame({ status: 'completed' });
    const player = GameService.addPlayer(game, 'Alice');
    game.cachedSettlements = { settlements: [], algorithm: 'test', source: 'client', generatedAt: '' };
    game.transactionHash = 'abc';

    GameService.markPlayerAsCompleted(game, player.id);
    expect(game.cachedSettlements).toBeUndefined();
  });

  it('does nothing for nonexistent player id', () => {
    const game = createTestGame();
    GameService.addPlayer(game, 'Alice');
    GameService.markPlayerAsCompleted(game, 'nonexistent');
    expect(game.players[0].completedAt).toBeUndefined();
  });
});

describe('GameService.markPlayerAsActive', () => {
  it('clears completedAt on the player', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    GameService.markPlayerAsCompleted(game, player.id);
    GameService.markPlayerAsActive(game, player.id);
    expect(game.players[0].completedAt).toBeUndefined();
  });

  it('clears settlement cache on completed game', () => {
    const game = createTestGame({ status: 'completed' });
    const player = GameService.addPlayer(game, 'Alice');
    game.cachedSettlements = { settlements: [], algorithm: 'test', source: 'client', generatedAt: '' };
    game.transactionHash = 'abc';

    GameService.markPlayerAsActive(game, player.id);
    expect(game.cachedSettlements).toBeUndefined();
  });
});

// ---- renamePlayer ----

describe('GameService.renamePlayer', () => {
  it('renames the player', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    GameService.renamePlayer(game, player.id, 'Alicia');
    expect(game.players[0].name).toBe('Alicia');
  });

  it('does not clear settlement cache', () => {
    const game = createTestGame({ status: 'completed' });
    const player = GameService.addPlayer(game, 'Alice');
    game.cachedSettlements = { settlements: [], algorithm: 'test', source: 'client', generatedAt: '' };
    game.transactionHash = 'abc';

    GameService.renamePlayer(game, player.id, 'Alicia');
    expect(game.cachedSettlements).toBeDefined();
    expect(game.transactionHash).toBe('abc');
  });

  it('does nothing for nonexistent player id', () => {
    const game = createTestGame();
    GameService.addPlayer(game, 'Alice');
    GameService.renamePlayer(game, 'nonexistent', 'Bob');
    expect(game.players[0].name).toBe('Alice');
  });

  it('trims the stored name and the activity entry', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    GameService.renamePlayer(game, player.id, '  Bob  ');
    expect(game.players[0].name).toBe('Bob');
    expect(game.activity![game.activity!.length - 1]).toMatchObject({ kind: 'player_renamed', playerName: 'Bob' });
  });

  it('a rename to the same name padded with spaces records no activity', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Alice');
    const before = game.activity?.length ?? 0;
    GameService.renamePlayer(game, player.id, ' Alice ');
    expect(game.activity?.length ?? 0).toBe(before);
    expect(game.players[0].name).toBe('Alice');
  });
});

// ---- validateGame ----

describe('GameService.validateGame', () => {
  it('delegates to settlementService.validateSettlements', () => {
    const balances: PlayerBalance[] = [
      { playerId: 'p1', playerName: 'Alice', totalBuyins: 100, totalCashouts: 100, netBalance: 0 },
    ];
    const result = GameService.validateGame(balances);
    expect(result.isValid).toBe(true);
  });

  it('blocks banker mode when no banker is chosen', () => {
    const balances: PlayerBalance[] = [
      { playerId: 'p1', playerName: 'Alice', totalBuyins: 100, totalCashouts: 100, netBalance: 0 },
    ];
    const result = GameService.validateGame(balances, undefined, undefined, 'banker');
    expect(result.isValid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/banker/i);
  });

  it('blocks banker mode when the banker id is not in the roster', () => {
    const balances: PlayerBalance[] = [
      { playerId: 'p1', playerName: 'Alice', totalBuyins: 100, totalCashouts: 100, netBalance: 0 },
    ];
    const result = GameService.validateGame(balances, undefined, 'ghost', 'banker');
    expect(result.isValid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/banker/i);
  });

  it('allows banker mode when a valid banker (zero activity) is chosen', () => {
    const balances: PlayerBalance[] = [
      { playerId: 'p1', playerName: 'Alice', totalBuyins: 100, totalCashouts: 100, netBalance: 0 },
      { playerId: 'bank', playerName: 'Banker', totalBuyins: 0, totalCashouts: 0, netBalance: 0 },
    ];
    const result = GameService.validateGame(balances, undefined, 'bank', 'banker');
    expect(result.isValid).toBe(true);
  });
});

// ---- cacheSettlements / getCachedSettlements / clearSettlementCache ----

describe('GameService settlement cache', () => {
  it('stores and retrieves cached settlements', () => {
    const game = createTestGame();
    const alice = GameService.addPlayer(game, 'Alice');
    GameService.addTransaction(game, alice.id, 'buyin', 100);

    const settlementResult: SettlementResult = {
      settlements: [{ from: 'Alice', to: 'Bob', amount: 100 }],
      algorithm: 'server-milp-v1',
      source: 'server',
      generatedAt: '2025-01-01',
    };

    GameService.cacheSettlements(game, settlementResult);
    const cached = GameService.getCachedSettlements(game);
    expect(cached).not.toBeNull();
    expect(cached!.settlements).toHaveLength(1);
    expect(cached!.algorithm).toBe('server-milp-v1');
  });

  it('returns null when no cache exists', () => {
    const game = createTestGame();
    expect(GameService.getCachedSettlements(game)).toBeNull();
  });

  it('returns null when transactionHash is undefined', () => {
    const game = createTestGame();
    game.cachedSettlements = {
      settlements: [],
      algorithm: 'test',
      source: 'client',
      generatedAt: '',
    };
    // transactionHash not set
    expect(GameService.getCachedSettlements(game)).toBeNull();
  });

  it('invalidates cache when transactions change', () => {
    const game = createTestGame();
    const alice = GameService.addPlayer(game, 'Alice');
    GameService.addTransaction(game, alice.id, 'buyin', 100);

    const settlementResult: SettlementResult = {
      settlements: [{ from: 'Alice', to: 'Bob', amount: 100 }],
      algorithm: 'test',
      source: 'client',
      generatedAt: '',
    };

    GameService.cacheSettlements(game, settlementResult);
    // Modify transactions after caching
    GameService.addTransaction(game, alice.id, 'cashout', 50);

    const cached = GameService.getCachedSettlements(game);
    expect(cached).toBeNull();
  });

  it('clearSettlementCache removes cache', () => {
    const game = createTestGame();
    game.cachedSettlements = {
      settlements: [],
      algorithm: 'test',
      source: 'client',
      generatedAt: '',
    };
    game.transactionHash = 'abc';

    GameService.clearSettlementCache(game);
    expect(game.cachedSettlements).toBeUndefined();
    expect(game.transactionHash).toBeUndefined();
  });
});

// ---- setSettlementMode / hasRememberedBanker ----

describe('GameService.setSettlementMode', () => {
  it('retains bankerPlayerId when switching to optimal (Direct)', () => {
    const game = createTestGame({ settlementMode: 'banker', bankerPlayerId: 'p1' });
    GameService.setSettlementMode(game, 'optimal');
    expect(game.settlementMode).toBe('optimal');
    expect(game.bankerPlayerId).toBe('p1'); // remembered, NOT cleared
  });

  it('assigns bankerPlayerId when entering banker mode with an id', () => {
    const game = createTestGame({ settlementMode: 'optimal' });
    GameService.setSettlementMode(game, 'banker', 'p2');
    expect(game.settlementMode).toBe('banker');
    expect(game.bankerPlayerId).toBe('p2');
  });

  it('keeps the remembered banker when entering banker mode without an id', () => {
    const game = createTestGame({ settlementMode: 'optimal', bankerPlayerId: 'p3' });
    GameService.setSettlementMode(game, 'banker');
    expect(game.settlementMode).toBe('banker');
    expect(game.bankerPlayerId).toBe('p3');
  });
});

describe('GameService.hasRememberedBanker', () => {
  it('is false when no bankerPlayerId is set', () => {
    const game = createTestGame({ players: [{ id: 'p1', name: 'A' }] });
    expect(GameService.hasRememberedBanker(game)).toBe(false);
  });

  it('is false when the remembered banker is no longer in the roster', () => {
    const game = createTestGame({ bankerPlayerId: 'gone', players: [{ id: 'p1', name: 'A' }] });
    expect(GameService.hasRememberedBanker(game)).toBe(false);
  });

  it('is true when the remembered banker is still in the roster', () => {
    const game = createTestGame({ bankerPlayerId: 'p1', players: [{ id: 'p1', name: 'A' }] });
    expect(GameService.hasRememberedBanker(game)).toBe(true);
  });
});

// ---- currencyChangeStamps ----

describe('GameService.currencyChangeStamps', () => {
  const done = (o: Partial<Game>) => createTestGame({ status: 'completed', ...o });

  it('stamps only unstamped completed games with the OLD currency', () => {
    const games = [done({ id: 'a' }), done({ id: 'b', currency: 'EUR' }), done({ id: 'c' })];
    const result = GameService.currencyChangeStamps(games, 'USD', 'GBP');
    expect(result.map(g => g.id)).toEqual(['a', 'c']);
    expect(result.every(g => g.currency === 'USD')).toBe(true);
  });

  it('a stamped completed game is untouched', () => {
    expect(GameService.currencyChangeStamps([done({ id: 'a', currency: 'USD' })], 'USD', 'GBP')).toEqual([]);
  });

  it('an active game stamped with the old currency moves to the NEW one', () => {
    const result = GameService.currencyChangeStamps(
      [createTestGame({ id: 'a', status: 'active', currency: 'USD' })],
      'USD',
      'GBP',
    );
    expect(result.map(g => [g.id, g.currency])).toEqual([['a', 'GBP']]);
  });

  it('an unstamped active game gets the NEW currency', () => {
    const result = GameService.currencyChangeStamps(
      [createTestGame({ id: 'a', status: 'active' }), createTestGame({ id: 'b', status: 'active', currency: '' as any })],
      'USD',
      'GBP',
    );
    expect(result.map(g => [g.id, g.currency])).toEqual([['a', 'GBP'], ['b', 'GBP']]);
  });

  it('an active game already in the new currency is omitted', () => {
    expect(
      GameService.currencyChangeStamps([createTestGame({ id: 'a', status: 'active', currency: 'GBP' })], 'USD', 'GBP'),
    ).toEqual([]);
  });

  // Replaces "withMissingCurrency includes active and completed games": both are
  // still covered in one pass, but each now follows its own rule.
  it('covers active and completed games in one pass, each by its own rule', () => {
    const games = [createTestGame({ id: 'a', status: 'active' }), done({ id: 'b' })];
    const result = GameService.currencyChangeStamps(games, 'USD', 'GBP');
    expect(result.map(g => [g.id, g.currency])).toEqual([['a', 'GBP'], ['b', 'USD']]);
  });

  it('does not mutate its input', () => {
    const game = createTestGame({ id: 'a', status: 'active', currency: 'USD' });
    const result = GameService.currencyChangeStamps([game], 'USD', 'GBP');
    expect(game.currency).toBe('USD');
    expect(result[0]).not.toBe(game);
    expect(result[0].currency).toBe('GBP');
  });

  it('includes games past the free history limit', () => {
    const games = Array.from({ length: 12 }, (_, i) => done({ id: `g${i}` }));
    const result = GameService.currencyChangeStamps(games, 'USD', 'GBP');
    expect(result).toHaveLength(12);
    expect(result.map(g => g.id)).toEqual(expect.arrayContaining(['g10', 'g11']));
  });
});

// ---- activity log ----

describe('GameService activity log', () => {
  it('addPlayer without a buy-in records player_added with no amount', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Ann');
    expect(game.activity).toHaveLength(1);
    expect(game.activity![0]).toMatchObject({ kind: 'player_added', playerId: player.id, playerName: 'Ann' });
    expect('to' in game.activity![0]).toBe(false);
    expect(game.transactions).toHaveLength(0);
  });

  it('addPlayer with startingBuyIn 100 records one player_added with to 100 and one buy-in transaction of 100', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Ann', 100);
    expect(game.activity).toHaveLength(1);
    expect(game.activity![0]).toMatchObject({ kind: 'player_added', playerId: player.id, to: 100 });
    expect(game.transactions).toHaveLength(1);
    expect(game.transactions[0]).toMatchObject({ playerId: player.id, type: 'buyin', amount: 100 });
  });

  it('addPlayer with startingBuyIn 0 adds no transaction and no amount', () => {
    const game = createTestGame();
    GameService.addPlayer(game, 'Ann', 0);
    expect(game.transactions).toHaveLength(0);
    expect('to' in game.activity![0]).toBe(false);
  });

  it('first buy-in set records buyin_set with to and no from', () => {
    const game = createTestGame();
    const p = GameService.addPlayer(game, 'Ann');
    GameService.setPlayerTransactionTotal(game, p.id, 'buyin', 100);
    const entry = game.activity![1];
    expect(entry).toMatchObject({ kind: 'buyin_set', playerId: p.id, playerName: 'Ann', to: 100 });
    expect('from' in entry).toBe(false);
  });

  it('buy-in change records from and to; lowering to 0 records to 0', () => {
    const game = createTestGame();
    const p = GameService.addPlayer(game, 'Ann', 100);
    GameService.setPlayerTransactionTotal(game, p.id, 'buyin', 300);
    expect(game.activity![1]).toMatchObject({ kind: 'buyin_set', from: 100, to: 300 });
    GameService.setPlayerTransactionTotal(game, p.id, 'buyin', 0);
    expect(game.activity![2]).toMatchObject({ kind: 'buyin_set', from: 300, to: 0 });
  });

  it('setting the same total records nothing', () => {
    const game = createTestGame();
    const p = GameService.addPlayer(game, 'Ann', 100);
    GameService.setPlayerTransactionTotal(game, p.id, 'buyin', 100);
    GameService.setPlayerTransactionTotal(game, p.id, 'cashout', 0);
    expect(game.activity).toHaveLength(1);
  });

  it('first cash-out has no from; a later change has from', () => {
    const game = createTestGame();
    const p = GameService.addPlayer(game, 'Ann');
    GameService.setPlayerTransactionTotal(game, p.id, 'cashout', 450);
    GameService.setPlayerTransactionTotal(game, p.id, 'cashout', 400);
    expect(game.activity![1]).toMatchObject({ kind: 'cashout_set', to: 450 });
    expect('from' in game.activity![1]).toBe(false);
    expect(game.activity![2]).toMatchObject({ kind: 'cashout_set', from: 450, to: 400 });
  });

  it('removePlayer records buy-in and cash-out totals', () => {
    const game = createTestGame();
    const p = GameService.addPlayer(game, 'Ann', 200);
    GameService.setPlayerTransactionTotal(game, p.id, 'cashout', 50);
    GameService.removePlayer(game, p.id);
    expect(game.activity![game.activity!.length - 1]).toMatchObject({
      kind: 'player_removed', playerId: p.id, playerName: 'Ann', to: 200, cashOut: 50,
    });
  });

  it('removePlayer omits cashOut when there is none; unknown id records nothing', () => {
    const game = createTestGame();
    const p = GameService.addPlayer(game, 'Ann', 200);
    GameService.removePlayer(game, 'nope');
    expect(game.activity).toHaveLength(1);
    GameService.removePlayer(game, p.id);
    expect(game.activity![1]).toMatchObject({ kind: 'player_removed', to: 200 });
    expect('cashOut' in game.activity![1]).toBe(false);
  });

  it('renamePlayer records previousName; same name records nothing', () => {
    const game = createTestGame();
    const p = GameService.addPlayer(game, 'Ann');
    GameService.renamePlayer(game, p.id, 'Ann');
    expect(game.activity).toHaveLength(1);
    GameService.renamePlayer(game, p.id, 'Anna');
    expect(game.activity![1]).toMatchObject({
      kind: 'player_renamed', playerId: p.id, playerName: 'Anna', previousName: 'Ann',
    });
  });

  it('completeGame and reopenGame record game rows', () => {
    const game = createTestGame();
    GameService.completeGame(game);
    GameService.reopenGame(game);
    expect(game.activity!.map(e => e.kind)).toEqual(['game_completed', 'game_reopened']);
    expect('playerId' in game.activity![0]).toBe(false);
  });

  it('a game with activity undefined starts a log on its first change', () => {
    const game = createTestGame();
    expect(game.activity).toBeUndefined();
    GameService.completeGame(game);
    expect(game.activity).toHaveLength(1);
  });

  it('replaces the activity array instead of mutating it', () => {
    const game = createTestGame();
    GameService.addPlayer(game, 'Ann');
    const before = game.activity;
    GameService.addPlayer(game, 'Bob');
    expect(game.activity).not.toBe(before);
    expect(before).toHaveLength(1);
  });

  it('setSettlementMode records nothing (done / back in are logged, see below)', () => {
    const game = createTestGame();
    const p = GameService.addPlayer(game, 'Ann');
    GameService.setSettlementMode(game, 'banker', p.id);
    expect(game.activity).toHaveLength(1);
  });
});

describe('GameService player done / back in activity', () => {
  const kinds = (g: Game) => (g.activity ?? []).map(e => e.kind);

  it('marking an active player completed logs one player_done', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Ann');
    GameService.markPlayerAsCompleted(game, player.id);
    const done = (game.activity ?? []).filter(e => e.kind === 'player_done');
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ playerId: player.id, playerName: 'Ann' });
  });

  it('marking an already-completed player completed logs nothing', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Ann');
    GameService.markPlayerAsCompleted(game, player.id);
    GameService.markPlayerAsCompleted(game, player.id);
    expect(kinds(game).filter(k => k === 'player_done')).toHaveLength(1);
  });

  it('markPlayerAsActive logs player_back_in only for a completed player', () => {
    const game = createTestGame();
    const player = GameService.addPlayer(game, 'Ann');
    GameService.markPlayerAsActive(game, player.id);
    expect(kinds(game)).not.toContain('player_back_in');
    GameService.markPlayerAsCompleted(game, player.id);
    GameService.markPlayerAsActive(game, player.id);
    const back = (game.activity ?? []).filter(e => e.kind === 'player_back_in');
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ playerId: player.id, playerName: 'Ann' });
  });
});
