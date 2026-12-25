import {
  Game,
  Transaction,
  Player,
  PlayerBalance,
  GameSummary,
  SettlementMeta,
  Validation,
  SettlementResult,
} from '@/types/game';
import { calculateOptimalSettlements, validateSettlements } from './settlementService';
import { hashTransactions } from '@/utils/hashUtils';
import { appendActivity } from '@/utils/activityLog';
import { nextDefaultGameName } from '@/utils/gameName';

export class GameService {
  static calculateBalances(game: Game): PlayerBalance[] {
    const balances: Map<string, PlayerBalance> = new Map();
    
    game.players.forEach(player => {
      balances.set(player.id, {
        playerId: player.id,
        playerName: player.name,
        totalBuyins: 0,
        totalCashouts: 0,
        netBalance: 0
      });
    });
    
    game.transactions.forEach(transaction => {
      const balance = balances.get(transaction.playerId);
      if (balance) {
        if (transaction.type === 'buyin') {
          balance.totalBuyins += transaction.amount;
          balance.netBalance -= transaction.amount;
        } else {
          balance.totalCashouts += transaction.amount;
          balance.netBalance += transaction.amount;
        }
      }
    });

    return Array.from(balances.values());
  }
  
  static generateGameSummary(game: Game): GameSummary {
    const balances = this.calculateBalances(game);
    const settlements = calculateOptimalSettlements(balances);
    const totalPot = balances.reduce((sum, b) => sum + b.totalBuyins, 0);
    const settlementMeta: SettlementMeta = {
      algorithm: 'client-greedy-v1',
      source: 'client',
      generatedAt: new Date().toISOString(),
    };

    return {
      game,
      balances,
      settlements,
      totalPot,
      settlementMeta,
    };
  }
  
  static addTransaction(
    game: Game,
    playerId: string,
    type: 'buyin' | 'cashout',
    amount: number
  ): Transaction {
    const transaction: Transaction = {
      id: `txn_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      playerId,
      type,
      amount,
      timestamp: new Date()
    };
    
    game.transactions.push(transaction);
    return transaction;
  }

  static setPlayerTransactionTotal(
    game: Game,
    playerId: string,
    type: 'buyin' | 'cashout',
    totalAmount: number
  ): Transaction | null {
    // Clear settlement cache when modifying completed games
    if (game.status === 'completed') {
      this.clearSettlementCache(game);
    }

    const existing = game.transactions.filter(
      transaction => transaction.playerId === playerId && transaction.type === type
    );
    const previousTotal = existing.reduce((sum, transaction) => sum + transaction.amount, 0);
    const newTotal = totalAmount <= 0 ? 0 : totalAmount;
    if (newTotal !== previousTotal) {
      appendActivity(game, {
        kind: type === 'buyin' ? 'buyin_set' : 'cashout_set',
        playerId,
        playerName: game.players.find(p => p.id === playerId)?.name,
        to: newTotal,
        ...(existing.length > 0 ? { from: previousTotal } : {}),
      });
    }

    const filteredTransactions = game.transactions.filter(
      transaction => !(transaction.playerId === playerId && transaction.type === type)
    );

    game.transactions.length = 0;
    game.transactions.push(...filteredTransactions);

    if (totalAmount <= 0) {
      return null;
    }

    const transaction: Transaction = {
      id: `txn_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      playerId,
      type,
      amount: totalAmount,
      timestamp: new Date()
    };

    game.transactions.push(transaction);
    return transaction;
  }
  
  static addPlayer(game: Game, name: string, startingBuyIn?: number): Player {
    const player: Player = {
      id: `player_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      name,
    };

    game.players.push(player);

    const buyIn = startingBuyIn !== undefined && startingBuyIn > 0 ? startingBuyIn : undefined;
    if (buyIn !== undefined) {
      // Same record addTransaction builds; not routed through
      // setPlayerTransactionTotal, which would add a second (buyin_set) entry.
      this.addTransaction(game, player.id, 'buyin', buyIn);
    }
    appendActivity(game, {
      kind: 'player_added',
      playerId: player.id,
      playerName: name,
      to: buyIn,
    });
    return player;
  }

  static removePlayer(game: Game, playerId: string): void {
    // Clear settlement cache when modifying completed games
    if (game.status === 'completed') {
      this.clearSettlementCache(game);
    }

    const removed = game.players.find(player => player.id === playerId);
    if (removed) {
      const totalOf = (type: 'buyin' | 'cashout') =>
        game.transactions
          .filter(t => t.playerId === playerId && t.type === type)
          .reduce((sum, t) => sum + t.amount, 0);
      const cashOut = totalOf('cashout');
      appendActivity(game, {
        kind: 'player_removed',
        playerId,
        playerName: removed.name,
        to: totalOf('buyin'),
        ...(cashOut > 0 ? { cashOut } : {}),
      });
    }

    // Remove player from players array
    game.players = game.players.filter(player => player.id !== playerId);

    // Cascade delete: remove all transactions for this player
    game.transactions = game.transactions.filter(
      transaction => transaction.playerId !== playerId
    );

    // If the removed player was the designated banker, clear the dangling id but
    // KEEP settlementMode === 'banker'. Silently flipping the game back to Direct
    // discarded a setting the host chose, with no prompt and nothing on screen to
    // notice it had happened. The resulting "banker mode, no banker" state is
    // deliberate. Locally, clearing the id is durable (survives restart). Over a
    // Firestore round-trip it isn't: saveGameToFirestore strips undefined fields
    // before a merge write, so the cleared id never overwrites the remote copy,
    // and a synced client can come back with banker mode plus the OLD, now-dangling
    // id instead of no id at all. That's tolerated, not fixed — every consumer
    // resolves bankerPlayerId against the current roster before using it, so a
    // dangling id behaves identically to an absent one. validateSettlements()
    // blocks completion either way until a banker is chosen, and the collapsed
    // Settings row shows "Set banker".
    if (game.bankerPlayerId === playerId) {
      game.bankerPlayerId = undefined;
      this.clearSettlementCache(game);
    }
  }

  /**
   * Switch settlement mode. In 'optimal' (Direct) mode the remembered
   * bankerPlayerId is RETAINED so toggling back to banker is one tap. In
   * 'banker' mode, pass bankerId to (re)assign the banker; omit it to keep the
   * remembered one. Invariant: callers must not enter 'banker' mode without a
   * valid banker — use hasRememberedBanker() to decide whether to prompt first.
   */
  static setSettlementMode(
    game: Game,
    mode: 'optimal' | 'banker',
    bankerId?: string,
  ): void {
    game.settlementMode = mode;
    if (mode === 'banker' && bankerId) {
      game.bankerPlayerId = bankerId;
    }
    this.clearSettlementCache(game);
  }

  /** True when a valid banker is remembered (id set and still in the roster). */
  static hasRememberedBanker(game: Game): boolean {
    return (
      !!game.bankerPlayerId &&
      game.players.some(p => p.id === game.bankerPlayerId)
    );
  }

  /**
   * Mark a player as completed (left the game)
   * Clears settlement cache if game is completed
   */
  static markPlayerAsCompleted(game: Game, playerId: string): void {
    // Clear settlement cache when modifying completed games
    if (game.status === 'completed') {
      this.clearSettlementCache(game);
    }

    const player = game.players.find(p => p.id === playerId);
    if (player) {
      const wasCompleted = !!player.completedAt;
      player.completedAt = new Date();
      if (!wasCompleted) {
        appendActivity(game, { kind: 'player_done', playerId, playerName: player.name });
      }
    }
  }

  /**
   * Reactivate a completed player (return to active status)
   * Clears settlement cache if game is completed
   */
  static markPlayerAsActive(game: Game, playerId: string): void {
    // Clear settlement cache when modifying completed games
    if (game.status === 'completed') {
      this.clearSettlementCache(game);
    }

    const player = game.players.find(p => p.id === playerId);
    if (player) {
      const wasCompleted = !!player.completedAt;
      delete player.completedAt;
      if (wasCompleted) {
        appendActivity(game, { kind: 'player_back_in', playerId, playerName: player.name });
      }
    }
  }

  /**
   * Rename a player
   * Deliberately does NOT clear settlement cache — name is cosmetic and
   * does not affect settlement calculations (hash is transaction-based).
   */
  static renamePlayer(game: Game, playerId: string, newName: string): void {
    const name = newName.trim();
    const index = game.players.findIndex(p => p.id === playerId);
    if (index !== -1) {
      const oldName = game.players[index].name;
      game.players[index] = { ...game.players[index], name };
      if (name !== oldName) {
        appendActivity(game, {
          kind: 'player_renamed',
          playerId,
          playerName: name,
          previousName: oldName,
        });
      }
    }
  }

  static validateGame(
    balances: PlayerBalance[],
    formatMoney?: (n: number) => string,
    bankerPlayerId?: string,
    settlementMode?: 'optimal' | 'banker',
    tolerance?: number,
  ): Validation {
    return validateSettlements(balances, formatMoney, bankerPlayerId, settlementMode, tolerance);
  }
  
  static completeGame(game: Game): void {
    // A retried completion (e.g. after a failed settlement solve) must not log twice.
    const alreadyCompleted = game.status === 'completed';
    game.status = 'completed';
    if (!alreadyCompleted) appendActivity(game, { kind: 'game_completed' });
  }

  /**
   * The currency a game should carry after the account currency changes from
   * `oldCurrency` to `newCurrency`, or undefined when it should not change.
   * - ACTIVE games take the new currency, stamped or not (product decision,
   *   2026-11-28): a host who starts a game, sees "$" and switches to GBP means
   *   that game to be in GBP, which the game screens already show.
   * - Other games with no currency (an empty string counts as none) get the OLD
   *   one, so their amounts keep their meaning. Stamped ones are left alone.
   */
  static currencyAfterChange(game: Game, oldCurrency: string, newCurrency: string): string | undefined {
    if (game.status === 'active') return game.currency === newCurrency ? undefined : newCurrency;
    return game.currency ? undefined : oldCurrency;
  }

  /**
   * Copies of the games whose currency changes on an account currency change
   * (see currencyAfterChange), carrying their new currency. Games that keep theirs
   * are omitted. Inputs are never mutated.
   */
  static currencyChangeStamps(games: Game[], oldCurrency: string, newCurrency: string): Game[] {
    const out: Game[] = [];
    for (const g of games) {
      const currency = GameService.currencyAfterChange(g, oldCurrency, newCurrency);
      if (currency !== undefined) out.push({ ...g, currency });
    }
    return out;
  }

  /**
   * Reopen a completed game for editing. Flips status back to active, clears
   * the cached settlement so the next completion re-solves from corrected
   * data, and clears statsCounted so the next completion counts as completed
   * again. Marks the game reopened for good, so a re-completion is not a first
   * completion for reminders (bug-658).
   */
  static reopenGame(game: Game): void {
    game.status = 'active';
    game.statsCounted = false;
    game.reopened = true;
    GameService.clearSettlementCache(game);
    appendActivity(game, { kind: 'game_reopened' });
  }

  static createGame(
    name: string | undefined,
    defaults?: {
      cashUnit?: number;
      settlementMode?: 'optimal' | 'banker';
      tolerance?: number;
      buyIn?: number;
      currency?: string;
      /** Names of the games already on the device; an omitted name skips them with a " (n)" suffix. */
      takenNames?: Iterable<string>;
    },
  ): Game {
    const date = new Date();
    const game: Game = {
      id: `game_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      // An omitted name is the game's own date, same instant the game is stamped with,
      // suffixed " (2)", " (3)"... when another game already has it.
      name: name ?? nextDefaultGameName(date, defaults?.takenNames ?? []),
      date,
      status: 'active',
      players: [],
      transactions: [],
      createdAt: new Date(),
    };
    // Seed only when a default is defined so an unset default preserves the
    // existing lazy-fallback behavior (cashUnit resolves to the currency note;
    // settlementMode absent is treated as 'optimal'; tolerance resolves to the
    // currency default at read time).
    if (defaults?.cashUnit !== undefined) game.cashUnit = defaults.cashUnit;
    if (defaults?.settlementMode !== undefined) game.settlementMode = defaults.settlementMode;
    if (defaults?.tolerance !== undefined) game.imbalanceTolerance = defaults.tolerance;
    // 0 means "off", which is what an absent field already means — stamp only
    // a live default so stored games don't accumulate inert zeros.
    if (defaults?.buyIn !== undefined && defaults.buyIn > 0) game.defaultBuyIn = defaults.buyIn;
    if (defaults?.currency !== undefined) game.currency = defaults.currency;
    return game;
  }

  /**
   * Cache settlement result in game object
   * Updates transaction hash for invalidation detection
   */
  static cacheSettlements(game: Game, settlementResult: SettlementResult): void {
    game.cachedSettlements = settlementResult;
    game.transactionHash = hashTransactions(game.transactions);
  }

  /**
   * Check if cached settlements are still valid
   * Returns cached result if valid, null if invalid or missing
   */
  static getCachedSettlements(game: Game): SettlementResult | null {
    if (!game.cachedSettlements || !game.transactionHash) {
      return null;
    }

    const currentHash = hashTransactions(game.transactions);
    if (currentHash !== game.transactionHash) {
      console.warn('[cache] Settlement cache invalidated - transactions changed');
      return null;
    }

    return game.cachedSettlements;
  }

  /**
   * Clear settlement cache (e.g., when game data changes)
   */
  static clearSettlementCache(game: Game): void {
    game.cachedSettlements = undefined;
    game.transactionHash = undefined;
  }
}
