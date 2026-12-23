import AsyncStorage from '@react-native-async-storage/async-storage';
import { Game } from '@/types/game';
import { prefKeyFor } from '@/services/userPrefsService';
import { withLegacyPayment, withSynthesizedMethods } from '@/utils/paymentMethods';

const GAMES_KEY = '@cashcage:games';
// Unparseable games text is copied here (per account: `<base>:<uid>`, the bare base with
// no uid) before the list is treated as empty. The value is a JSON array of
// { at, raw } entries, oldest first, at most GAMES_BACKUP_LIMIT. Not cleared by clearAll:
// it is the only copy of whatever the unreadable text held. Account deletion removes it
// (ACCOUNT_KEY_BASES).
export const GAMES_BACKUP_KEY_BASE = '@cashcage:games.corrupt';
export const GAMES_BACKUP_LIMIT = 3;

/** One stored copy of unreadable games text. */
type BackupEntry = { at: number; raw: string };

function isBackupEntry(e: unknown): e is BackupEntry {
  return e !== null && typeof e === 'object' && typeof (e as { raw?: unknown }).raw === 'string';
}
// Total `raw.length` across all entries. The backup is ONE AsyncStorage value, and Android's
// async-storage reads a row only up to ~2 MB (DB limit 6 MB), so three copies of a large
// history could make it unwritable and, because loadGamesForWrite throws when the backup
// cannot be written, block every game write. Oldest entries go first; the newest is always
// kept, even alone over the cap, since it is the one that must be preserved.
export const GAMES_BACKUP_MAX_CHARS = 1_500_000;
const ACTIVE_GAME_ID_KEY = '@cashcage:activeGameId';
// Durable record of games whose Firestore write/delete had not been acknowledged.
// SyncService keeps this in step with its in-memory maps; see the comment on
// pendingSaves in syncService.ts for why the in-memory copy alone is not enough.
const PENDING_MUTATIONS_KEY = '@cashcage:pendingMutations';
// Uid whose games the local list holds; written with the list, removed last by clearAll.
const GAMES_OWNER_KEY = '@cashcage:gamesOwner';

/**
 * Game ids with an unconfirmed local write (saves) or delete (deletes), plus
 * SHARE ids — not game ids — with an unconfirmed /sharedGames delete
 * (sharedDeletes).
 *
 * uid stamps the owner. GameContext swallows a failed clearAll() on user switch, and
 * these markers drive a Firestore PUSH — without the stamp, a swallowed failure would
 * write the previous account's game into the next account's collection.
 */
export interface PendingMutations {
  uid: string | null;
  saves: string[];
  deletes: string[];
  sharedDeletes: string[];
}

export class StorageService {
  static async saveGames(games: Game[]): Promise<void> {
    try {
      // Dual-write the derived legacy preferredPayment so a shipped 2.0.2 client reading
      // this same store still sees the player's default method. Derived here, never stored
      // in memory — see spec §2.
      await AsyncStorage.setItem(GAMES_KEY, JSON.stringify(games.map(withLegacyPayment)));
    } catch (error) {
      console.error('Error saving games:', error);
      throw error;
    }
  }

  /**
   * Read the games for DISPLAY (app start-up). Never throws: a failed read shows an empty
   * list for this launch and writes nothing.
   *
   * Anything that reads, changes and writes the list back must use loadGamesForWrite.
   * Saving from a false [] erases every other stored game (ultra review 1.1).
   */
  static async loadGames(uid?: string): Promise<Game[]> {
    try {
      return await StorageService.loadGamesForWrite(uid);
    } catch (error) {
      console.error('Error loading games:', error);
      return [];
    }
  }

  /**
   * Read the games for a read-modify-write. Throws when the stored text cannot be read,
   * so the caller writes nothing. A game with a missing players/transactions list reads
   * with an empty one, and a non-object entry is skipped, so one bad game cannot hide the
   * others. Text that is not a JSON array is copied to the account's backup key (see
   * GAMES_BACKUP_KEY_BASE; the last GAMES_BACKUP_LIMIT distinct copies are kept) and reads as
   * []; if that copy cannot be written, this throws rather than let a write replace text
   * that was never backed up.
   */
  static async loadGamesForWrite(uid?: string): Promise<Game[]> {
    const jsonValue = await AsyncStorage.getItem(GAMES_KEY);
    if (!jsonValue) return [];

    let games: unknown;
    try {
      games = JSON.parse(jsonValue);
    } catch {
      games = undefined;
    }
    if (!Array.isArray(games)) {
      await StorageService.backUpUnreadableGames(jsonValue, uid);
      return [];
    }

    // Deserialize Date objects (AsyncStorage stores JSON, dates become strings)
    return games
      .filter((game: any) => game !== null && typeof game === 'object')
      .map((game: any) => ({
        ...game,
        // A repaired copy is marked so it is never pushed over the intact remote game
        // (ultra review 3.2). Spread above keeps an existing mark through later loads.
        ...(Array.isArray(game.players) && Array.isArray(game.transactions)
          ? {}
          : { listsRepaired: true as const }),
        date: new Date(game.date),
        createdAt: new Date(game.createdAt),
        // Spread, don't whitelist. A field-by-field rebuild silently drops any
        // Player field added later (preferredPayment, savedPlayerId), and the
        // stripped result gets written straight back to storage and Firestore.
        players: (Array.isArray(game.players) ? game.players : []).map((p: any) => withSynthesizedMethods({
          ...p,
          completedAt: p.completedAt ? new Date(p.completedAt) : undefined,
        })),
        transactions: (Array.isArray(game.transactions) ? game.transactions : []).map((t: any) => ({
          ...t,
          timestamp: new Date(t.timestamp),
        })),
        // Absent stays undefined: a game from before the activity log has none.
        ...(Array.isArray(game.activity)
          ? { activity: game.activity.map((e: any) => ({ ...e, at: new Date(e.at) })) }
          : {}),
      }));
  }

  /**
   * Append the unreadable text to this account's backup, dropping the oldest entry past
   * GAMES_BACKUP_LIMIT. The same text again (every launch re-reads it) is not stored twice.
   * A pre-existing value that is not an entry array is kept as one legacy entry.
   */
  private static async backUpUnreadableGames(raw: string, uid?: string): Promise<void> {
    const key = uid ? prefKeyFor(GAMES_BACKUP_KEY_BASE, uid) : GAMES_BACKUP_KEY_BASE;
    const existing = await AsyncStorage.getItem(key);
    let entries: BackupEntry[] = [];
    if (existing !== null) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(existing);
      } catch {
        parsed = undefined;
      }
      const isEntries = Array.isArray(parsed) && parsed.every(isBackupEntry);
      entries = isEntries ? (parsed as BackupEntry[]) : [{ at: 0, raw: existing }];
    }
    if (!entries.some((e) => e.raw === raw)) {
      entries = [...entries, { at: Date.now(), raw }].slice(-GAMES_BACKUP_LIMIT);
      // Measured on the stored JSON: escaping can make it much longer than the raw text.
      let serialized = JSON.stringify(entries);
      while (entries.length > 1 && serialized.length > GAMES_BACKUP_MAX_CHARS) {
        entries = entries.slice(1);
        serialized = JSON.stringify(entries);
      }
      await AsyncStorage.setItem(key, serialized);
    }
    console.error('Stored games are not a JSON array; copied to', key);
  }

  static async saveActiveGameId(gameId: string | null): Promise<void> {
    try {
      if (gameId === null) {
        await AsyncStorage.removeItem(ACTIVE_GAME_ID_KEY);
      } else {
        await AsyncStorage.setItem(ACTIVE_GAME_ID_KEY, gameId);
      }
    } catch (error) {
      console.error('Error saving active game ID:', error);
      throw error;
    }
  }

  static async loadActiveGameId(): Promise<string | null> {
    try {
      return await AsyncStorage.getItem(ACTIVE_GAME_ID_KEY);
    } catch (error) {
      console.error('Error loading active game ID:', error);
      return null;
    }
  }

  /**
   * Read the durable pending-mutation markers. Returns empty lists rather than
   * throwing: a missing or corrupt marker file must not stop the app loading, it
   * just costs cross-restart protection for whatever it was tracking.
   */
  static async loadPendingMutations(): Promise<PendingMutations> {
    try {
      const jsonValue = await AsyncStorage.getItem(PENDING_MUTATIONS_KEY);
      if (!jsonValue) return { uid: null, saves: [], deletes: [], sharedDeletes: [] };

      const parsed = JSON.parse(jsonValue);
      const ids = (v: any): string[] => (Array.isArray(v) ? v.filter(id => typeof id === 'string') : []);
      return {
        uid: typeof parsed?.uid === 'string' ? parsed.uid : null,
        saves: ids(parsed?.saves),
        deletes: ids(parsed?.deletes),
        // Absent on marker files written before this key existed — ids() returns []
        // for it, so a device already in the field hydrates without throwing.
        sharedDeletes: ids(parsed?.sharedDeletes),
      };
    } catch (error) {
      console.error('Error loading pending mutations:', error);
      return { uid: null, saves: [], deletes: [], sharedDeletes: [] };
    }
  }

  static async savePendingMutations(pending: PendingMutations): Promise<void> {
    try {
      await AsyncStorage.setItem(PENDING_MUTATIONS_KEY, JSON.stringify(pending));
    } catch (error) {
      console.error('Error saving pending mutations:', error);
      throw error;
    }
  }

  /** Uid the local games list belongs to; null only when unstamped. Throws on a read error. */
  static async loadGamesOwner(): Promise<string | null> {
    try {
      return (await AsyncStorage.getItem(GAMES_OWNER_KEY)) || null;
    } catch (error) {
      console.error('Error loading games owner:', error);
      throw error;
    }
  }

  /** Stamp the local games list with its owner. Throws on a write error. */
  static async saveGamesOwner(uid: string): Promise<void> {
    try {
      await AsyncStorage.setItem(GAMES_OWNER_KEY, uid);
    } catch (error) {
      console.error('Error saving games owner:', error);
      throw error;
    }
  }

  static async clearAll(): Promise<void> {
    try {
      await AsyncStorage.removeItem(GAMES_KEY);
      await AsyncStorage.removeItem(ACTIVE_GAME_ID_KEY);
      // Cleared here, NOT in SyncService.clearPendingMutations(): dropping the
      // in-memory maps alone is what process death looks like, and that case must
      // keep its markers. A user switch is the one place both halves go.
      await AsyncStorage.removeItem(PENDING_MUTATIONS_KEY);
      // Last, so a failed clear leaves an owner mismatch, not an unstamped list.
      await AsyncStorage.removeItem(GAMES_OWNER_KEY);
    } catch (error) {
      console.error('Error clearing storage:', error);
      throw error;
    }
  }
}
