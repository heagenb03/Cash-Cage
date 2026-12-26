import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UsageError } from './lock.mjs';

const FIXTURE_DIR = fileURLToPath(new URL('../fixtures/', import.meta.url));
export const FIXTURE_NAMES = [
  'one-game', 'two-games', 'history-15', 'mixed-currency', 'active-game', 'payments', 'unstamped', 'jpy-large', 'net-crosses-zero', 'sparse-host', 'old-empty-games', 'store-demo',
];

// Mirrors deserializeFirestoreGame (frontend/services/firebaseService.ts): anything else is dropped on read.
export const GAME_FIELDS = [
  'id', 'name', 'date', 'status', 'players', 'transactions', 'createdAt', 'syncedAt', 'cashUnit',
  'imbalanceTolerance', 'currency', 'settlementMode', 'bankerPlayerId', 'statsCounted', 'defaultBuyIn',
  'shareId', 'shareAcked', 'activity',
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
export const ACCOUNT_CURRENCIES = [
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'BRL', 'MXN', 'CHF', 'ILS', 'NOK', 'SEK', 'DKK', 'PLN', 'TRY', 'AED',
];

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

// The app's PaymentMethod union (frontend/types/game.ts).
export const PAYMENT_METHOD_KEYS = ['cash', 'venmo', 'paypal', 'cashapp', 'zelle', 'applecash', 'other'];

/** methods / defaultMethod fields for a player entry; unknown keys throw. */
function paymentFields(name, p) {
  const out = {};
  if (p.methods !== undefined) {
    for (const k of Object.keys(p.methods)) {
      if (!PAYMENT_METHOD_KEYS.includes(k)) {
        throw new UsageError(`fixture ${name}: ${p.name} has unknown payment method "${k}"`);
      }
    }
    out.methods = { ...p.methods };
  }
  if (p.defaultMethod !== undefined) {
    if (!PAYMENT_METHOD_KEYS.includes(p.defaultMethod)) {
      throw new UsageError(`fixture ${name}: ${p.name} has unknown defaultMethod "${p.defaultMethod}"`);
    }
    out.defaultMethod = p.defaultMethod;
  }
  return out;
}

/** Read and parse a fixture file. Throws UsageError for an unknown name. */
export function readFixtureSpec(name) {
  assertFixtureName(name);
  return JSON.parse(readFileSync(`${FIXTURE_DIR}${name}.json`, 'utf8'));
}

/**
 * Expand a fixture file into app-shaped games and saved players, dates resolved against now.
 * accountCurrency is the stamp for active games that don't name their own currency.
 * Returns { games, savedPlayers, account } where account is the fixture's `account` or null.
 */
export function buildFixture(name, now, accountCurrency = 'USD') {
  return buildFixtureFromSpec(name, readFixtureSpec(name), now, accountCurrency);
}

export function buildFixtureFromSpec(name, spec, now, accountCurrency = 'USD') {
  const account = spec.account ?? null;
  if (account && !ACCOUNT_CURRENCIES.includes(account.currency)) {
    throw new UsageError(`fixture ${name}: account.currency "${account.currency}" is not one of ${ACCOUNT_CURRENCIES.join(', ')}`);
  }
  const cashUnit = spec.cashUnit ?? 5;
  const imbalanceTolerance = spec.imbalanceTolerance ?? 2.5;
  const savedPlayers = spec.savedPlayers.map((p) => ({
    id: savedId(p.name),
    name: p.name,
    ...paymentFields(name, p),
    updatedAt: now.getTime(),
  }));
  const savedIds = new Set(savedPlayers.map((p) => p.id));

  const games = spec.games.map((g, gi) => {
    const gameId = `qa_${name}_g${gi + 1}`;
    const date = resolveOffset(g.date, now);
    const completed = g.status === 'completed';
    const players = [];
    const transactions = [];
    const activity = [];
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
        // done: a player who cashed out while the game runs (active games only), at their cashout time.
        completedAt: completed
          ? new Date(date.getTime() + 4 * UNIT_MS.h)
          : p.done === true
            ? new Date(date.getTime() + 3 * UNIT_MS.h + pi * 60000)
            : undefined,
        ...paymentFields(name, p),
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
      if (g.activity === true) activity.push(...playerActivity(name, g, p, pi, playerId, date, completed));
    });
    if (g.activity === true && completed) {
      activity.push({ at: new Date(date.getTime() + 4 * UNIT_MS.h), kind: 'game_completed' });
    }
    activity.sort((a, b) => a.at - b.at);
    return {
      id: gameId,
      name: g.name,
      date,
      status: g.status,
      players,
      transactions,
      createdAt: date,
      cashUnit,
      imbalanceTolerance,
      settlementMode: 'optimal',
      // unstamped: the key stays absent (undefined is dropped by toFirestoreGame); null would be stamped by `??`.
      currency: g.unstamped === true ? undefined : fixtureGameCurrency(g, completed, accountCurrency),
      // false: seeding never raises the user-doc counters, so reopening a seeded game must not
      // subtract it. Re-completing it then counts it once, like any uncounted game.
      statsCounted: completed ? false : undefined,
      activity: g.activity === true ? activity.map((e, i) => ({ id: `${gameId}_a${i + 1}`, ...e })) : undefined,
    };
  });
  return { games, savedPlayers, account };
}

/**
 * One player's activity-log entries (ActivityEntry in frontend/types/game.ts, minus id). buyinSteps are
 * cumulative buy-in totals ending at buyin; a $0 cash-out logs nothing; player_done only on active games.
 */
function playerActivity(fixtureName, g, p, pi, playerId, date, completed) {
  const steps = p.buyinSteps ?? [p.buyin];
  const ascending = steps.every((v, i) => i === 0 || v > steps[i - 1]);
  if (!ascending || steps.at(-1) !== p.buyin) {
    throw new UsageError(`fixture ${fixtureName}: ${g.name} ${p.name} buyinSteps must ascend and end at buyin ${p.buyin}`);
  }
  const who = { playerId, playerName: p.name };
  const at = (ms) => new Date(date.getTime() + ms + pi * 60000);
  const entries = [{ at: at(0), kind: 'player_added', ...who, to: steps[0] }];
  for (let k = 1; k < steps.length; k++) {
    entries.push({ at: at(k * 45 * 60000), kind: 'buyin_set', ...who, from: steps[k - 1], to: steps[k] });
  }
  if (p.cashout !== undefined && p.cashout > 0) {
    entries.push({ at: at(3 * UNIT_MS.h), kind: 'cashout_set', ...who, to: p.cashout });
  }
  if (!completed && p.done === true) entries.push({ at: at(3 * UNIT_MS.h + 30000), kind: 'player_done', ...who });
  return entries;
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
