import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UsageError } from './lock.mjs';

const FIXTURE_DIR = fileURLToPath(new URL('../fixtures/', import.meta.url));
export const FIXTURE_NAMES = ['one-game', 'two-games', 'history-15', 'mixed-currency', 'active-game'];

// Mirrors deserializeFirestoreGame (frontend/services/firebaseService.ts): anything else is dropped on read.
export const GAME_FIELDS = [
  'id', 'name', 'date', 'status', 'players', 'transactions', 'createdAt', 'syncedAt', 'cashUnit',
  'imbalanceTolerance', 'currency', 'settlementMode', 'bankerPlayerId', 'statsCounted', 'defaultBuyIn',
  'shareId', 'shareAcked',
];
export const PLAYER_FIELDS = [
  'id', 'name', 'completedAt', 'preferredPayment', 'methods', 'defaultMethod', 'savedPlayerId',
];
const TRANSACTION_FIELDS = ['id', 'playerId', 'type', 'amount', 'timestamp'];

const UNIT_MS = { d: 86400000, h: 3600000 };

/** "-120d", "-3h", "0d" -> a Date relative to now. Anything else throws. */
export function resolveOffset(s, now) {
  const m = /^(-?\d+)([dh])$/.exec(s ?? '');
  if (!m) throw new UsageError(`bad date offset "${s}"; use e.g. -120d or -3h`);
  return new Date(now.getTime() + Number(m[1]) * UNIT_MS[m[2]]);
}

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const savedId = (name) => `sp_qa_${slug(name)}`;

// Mirrors CURRENCY_CODES in frontend/constants/Currencies.ts (a test pins them equal).
export const ACCOUNT_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'BRL', 'MXN', 'CHF'];

/** The user doc's currency if the app would accept it, else USD (what the app falls back to). */
export function accountCurrencyFrom(docCurrency) {
  return ACCOUNT_CURRENCIES.includes(docCurrency) ? docCurrency : 'USD';
}

/**
 * Every fixture game is stamped. Its own currency wins. Otherwise completed games are USD, so a
 * seed after a currency change doesn't resolve them to the new currency, and active games take the
 * account currency, as the app does (active games follow a change; GameService.currencyAfterChange).
 */
export function fixtureGameCurrency(g, completed, accountCurrency) {
  return g.currency ?? (completed ? 'USD' : accountCurrency);
}

/** Throws UsageError for an unknown fixture name. */
export function assertFixtureName(name) {
  if (!FIXTURE_NAMES.includes(name)) {
    throw new UsageError(`unknown fixture "${name}"; use one of ${FIXTURE_NAMES.join(', ')}`);
  }
}

/**
 * Expand a fixture file into app-shaped games and saved players, dates resolved against now.
 * accountCurrency is the stamp for active games that don't name their own currency.
 */
export function buildFixture(name, now, accountCurrency = 'USD') {
  assertFixtureName(name);
  const spec = JSON.parse(readFileSync(`${FIXTURE_DIR}${name}.json`, 'utf8'));
  const savedPlayers = spec.savedPlayers.map((p) => ({
    id: savedId(p.name),
    name: p.name,
    updatedAt: now.getTime(),
  }));
  const savedIds = new Set(savedPlayers.map((p) => p.id));

  const games = spec.games.map((g, gi) => {
    const gameId = `qa_${name}_g${gi + 1}`;
    const date = resolveOffset(g.date, now);
    const completed = g.status === 'completed';
    const players = [];
    const transactions = [];
    g.players.forEach((p, pi) => {
      const playerId = `${gameId}_p${pi + 1}`;
      let savedPlayerId;
      if (p.saved) {
        savedPlayerId = savedId(p.name);
        if (!savedIds.has(savedPlayerId)) {
          throw new Error(`fixture ${name}: ${p.name} is saved: true but not in savedPlayers`);
        }
      }
      players.push({
        id: playerId,
        name: p.name,
        completedAt: completed ? new Date(date.getTime() + 4 * UNIT_MS.h) : undefined,
        savedPlayerId,
      });
      transactions.push({
        id: `${playerId}_buyin`,
        playerId,
        type: 'buyin',
        amount: p.buyin,
        timestamp: new Date(date.getTime() + pi * 60000),
      });
      if (p.cashout !== undefined && p.cashout > 0) {
        transactions.push({
          id: `${playerId}_cashout`,
          playerId,
          type: 'cashout',
          amount: p.cashout,
          timestamp: new Date(date.getTime() + 3 * UNIT_MS.h + pi * 60000),
        });
      }
    });
    return {
      id: gameId,
      name: g.name,
      date,
      status: g.status,
      players,
      transactions,
      createdAt: date,
      cashUnit: 5,
      imbalanceTolerance: 2.5,
      settlementMode: 'optimal',
      currency: fixtureGameCurrency(g, completed, accountCurrency),
      // false: seeding never raises the user-doc counters, so reopening a seeded game must not
      // subtract it. Re-completing it then counts it once, like any uncounted game.
      statsCounted: completed ? false : undefined,
    };
  });
  return { games, savedPlayers };
}

const pick = (obj, keys) => {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
};

/** Only the fields the app's reader keeps; undefined dropped; Dates left for the admin SDK. */
export function toFirestoreGame(game) {
  const doc = pick(game, GAME_FIELDS);
  doc.players = game.players.map((p) => pick(p, PLAYER_FIELDS));
  doc.transactions = game.transactions.map((t) => pick(t, TRANSACTION_FIELDS));
  return doc;
}
