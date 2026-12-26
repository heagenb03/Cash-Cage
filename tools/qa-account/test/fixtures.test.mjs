import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  resolveOffset,
  buildFixture,
  toFirestoreGame,
  FIXTURE_NAMES,
  GAME_FIELDS,
  PLAYER_FIELDS,
  ACCOUNT_CURRENCIES,
  accountCurrencyFrom,
  fixtureGameCurrency,
  assertFixtureName,
  readFixtureSpec,
} from '../lib/fixtures.mjs';

const now = new Date('2026-11-29T12:00:00Z');
const DAY = 86400000;

const sum = (txs, type) => txs.filter((t) => t.type === type).reduce((s, t) => s + t.amount, 0);
const pot = (g) => sum(g.transactions, 'buyin');
const newestFirst = (games) =>
  games.filter((g) => g.status === 'completed').sort((a, b) => b.date - a.date);

test('resolveOffset handles days, hours and zero', () => {
  assert.equal(resolveOffset('-120d', now).getTime(), now.getTime() - 120 * DAY);
  assert.equal(resolveOffset('-3h', now).getTime(), now.getTime() - 3 * 3600000);
  assert.equal(resolveOffset('0d', now).getTime(), now.getTime());
});

for (const bad of ['garbage', '', '-1.5d', '5x', '-d']) {
  test(`resolveOffset rejects "${bad}"`, () => {
    assert.throws(() => resolveOffset(bad, now));
  });
}

test('the twelve fixtures exist', () => {
  assert.deepEqual(
    [...FIXTURE_NAMES].sort(),
    ['active-game', 'history-15', 'jpy-large', 'mixed-currency', 'net-crosses-zero', 'old-empty-games', 'one-game', 'payments', 'sparse-host', 'store-demo', 'two-games', 'unstamped'],
  );
});

for (const name of ['one-game', 'two-games', 'history-15', 'mixed-currency', 'active-game', 'payments', 'unstamped', 'jpy-large', 'net-crosses-zero', 'sparse-host', 'old-empty-games', 'store-demo']) {
  test(`${name}: completed games balance, saved links resolve, ids unique, keys whitelisted`, () => {
    const { games, savedPlayers } = buildFixture(name, now);
    const savedIds = new Set(savedPlayers.map((p) => p.id));
    assert.equal(savedIds.size, savedPlayers.length, 'saved ids unique');
    const gameIds = new Set(games.map((g) => g.id));
    assert.equal(gameIds.size, games.length, 'game ids unique');
    for (const g of games) {
      assert.match(g.id, new RegExp(`^qa_${name}_g[0-9]+$`));
      if (g.status === 'completed') {
        assert.equal(sum(g.transactions, 'cashout'), pot(g), `${g.name} balances`);
        // Seeding never raises the user-doc counters, so a reopen must not subtract this game.
        assert.equal(g.statsCounted, false);
        assert.equal(toFirestoreGame(g).statsCounted, false);
        assert.ok(g.players.every((p) => p.completedAt instanceof Date), 'players completed');
      } else {
        assert.ok(!('statsCounted' in toFirestoreGame(g)), 'active game has no statsCounted');
      }
      const playerIds = new Set(g.players.map((p) => p.id));
      assert.equal(playerIds.size, g.players.length, 'player ids unique within game');
      for (const p of g.players) {
        if (p.savedPlayerId !== undefined) assert.ok(savedIds.has(p.savedPlayerId), p.savedPlayerId);
        const mine = g.transactions.filter((t) => t.playerId === p.id);
        assert.ok(mine.filter((t) => t.type === 'buyin').length === 1, 'one buyin per player');
        assert.ok(mine.filter((t) => t.type === 'cashout').length <= 1, 'at most one cashout');
      }
      const doc = toFirestoreGame(g);
      for (const k of Object.keys(doc)) assert.ok(GAME_FIELDS.includes(k), `game key ${k}`);
      for (const p of doc.players) {
        for (const k of Object.keys(p)) assert.ok(PLAYER_FIELDS.includes(k), `player key ${k}`);
      }
      assert.ok(!Object.values(doc).includes(undefined), 'no undefined values');
    }
  });
}

test('saved players come with a saved: true link in some game', () => {
  const { games, savedPlayers } = buildFixture('history-15', now);
  const linked = new Set(games.flatMap((g) => g.players.map((p) => p.savedPlayerId)));
  assert.ok(savedPlayers.every((sp) => linked.has(sp.id)));
  assert.ok(savedPlayers.every((sp) => /^sp_qa_[a-z0-9-]+$/.test(sp.id)));
});

test('history-15: 15 completed games in the last 200 days, $10,000 pot hidden from Free', () => {
  const { games } = buildFixture('history-15', now);
  const done = newestFirst(games);
  assert.equal(done.length, 15);
  assert.equal(games.length, 15);
  for (const g of done) {
    assert.ok(g.date <= now && g.date >= new Date(now.getTime() - 200 * DAY), g.name);
  }
  const biggest = Math.max(...done.map(pot));
  assert.equal(biggest, 10000);
  const idx = done.findIndex((g) => pot(g) === biggest);
  assert.ok(idx >= 10, `biggest pot at newest-first index ${idx}`);
  assert.equal(done.filter((g) => pot(g) === biggest).length, 1);
});

test('one-game and two-games have 1 and 2 completed games', () => {
  assert.equal(newestFirst(buildFixture('one-game', now).games).length, 1);
  assert.equal(newestFirst(buildFixture('two-games', now).games).length, 2);
});

test('mixed-currency has at least 2 EUR and 2 USD games', () => {
  const { games } = buildFixture('mixed-currency', now);
  assert.ok(games.filter((g) => g.currency === 'EUR').length >= 2);
  assert.ok(games.filter((g) => g.currency === 'USD').length >= 2);
});

test('active-game has one active game with at least 3 bought-in players', () => {
  const { games } = buildFixture('active-game', now);
  assert.equal(games.length, 1);
  assert.equal(games[0].status, 'active');
  const buyers = new Set(games[0].transactions.filter((t) => t.type === 'buyin').map((t) => t.playerId));
  assert.ok(buyers.size >= 3);
});

test('old-empty-games: three active games 3 days old, one with a buy-in, one with a cash-out, none completed', () => {
  const { games } = buildFixture('old-empty-games', now);
  assert.equal(games.length, 3);
  assert.ok(games.every((g) => g.status === 'active'));
  for (const g of games) {
    assert.equal(g.createdAt.getTime(), now.getTime() - 3 * DAY, g.name);
    for (const t of g.transactions) assert.ok(now - t.timestamp > DAY, `${g.name} transaction is over a day old`);
  }
  const withCashout = games.filter((g) => g.transactions.some((t) => t.type === 'cashout'));
  assert.deepEqual(withCashout.map((g) => g.name), ['Real Game']);
  const rest = games.filter((g) => !withCashout.includes(g));
  assert.deepEqual(rest.map((g) => g.transactions.length).sort(), [0, 1]);
});

test('buildFixture rejects an unknown fixture', () => {
  assert.throws(() => buildFixture('nope', now));
});

test('history-15 stays within 135 days, so it is not older than the QA account (created mid-Jul 2026)', () => {
  const { games } = buildFixture('history-15', now);
  for (const g of games) assert.ok(g.date >= new Date(now.getTime() - 135 * DAY), g.name);
});

test('dates resolve against now, so a later now moves every game', () => {
  const later = new Date(now.getTime() + 30 * DAY);
  const a = buildFixture('history-15', now).games;
  const b = buildFixture('history-15', later).games;
  assert.equal(b[0].date.getTime() - a[0].date.getTime(), 30 * DAY);
});

for (const name of ['one-game', 'two-games', 'history-15', 'active-game']) {
  test(`${name}: with no account currency, every game is stamped USD, so seeding is deterministic`, () => {
    for (const g of buildFixture(name, now).games) {
      assert.equal(g.currency, 'USD', g.name);
      assert.equal(toFirestoreGame(g).currency, 'USD', g.name);
    }
  });
}

test('active-game: the active game takes the account currency', () => {
  const [g] = buildFixture('active-game', now, 'EUR').games;
  assert.equal(g.status, 'active');
  assert.equal(g.currency, 'EUR');
  assert.equal(toFirestoreGame(g).currency, 'EUR');
});

test('an account currency never re-stamps completed games', () => {
  for (const g of buildFixture('history-15', now, 'EUR').games) assert.equal(g.currency, 'USD', g.name);
  const mixed = buildFixture('mixed-currency', now, 'JPY').games.map((g) => g.currency).sort();
  assert.deepEqual(mixed, ['EUR', 'EUR', 'USD', 'USD']);
});

test('mixed-currency keeps its own currencies: 2 USD and 2 EUR', () => {
  const currencies = buildFixture('mixed-currency', now).games.map((g) => g.currency).sort();
  assert.deepEqual(currencies, ['EUR', 'EUR', 'USD', 'USD']);
});

test('ACCOUNT_CURRENCIES matches the app catalog in frontend/constants/Currencies.ts', () => {
  const src = readFileSync(new URL('../../../frontend/constants/Currencies.ts', import.meta.url), 'utf8');
  const appCodes = [...src.matchAll(/^\s+([A-Z]{3}): \{ code: '([A-Z]{3})'/gm)].map((m) => m[2]);
  assert.equal(appCodes.length, 17);
  assert.deepEqual([...ACCOUNT_CURRENCIES].sort(), appCodes.sort());
});

test('accountCurrencyFrom keeps a known code and falls back to USD otherwise', () => {
  assert.equal(accountCurrencyFrom('EUR'), 'EUR');
  for (const bad of [undefined, null, '', 'eur', 'XYZ', 42]) assert.equal(accountCurrencyFrom(bad), 'USD', String(bad));
});

test('fixtureGameCurrency: own currency wins; else completed → USD, active → account', () => {
  assert.equal(fixtureGameCurrency({ currency: 'GBP' }, false, 'EUR'), 'GBP');
  assert.equal(fixtureGameCurrency({ currency: 'GBP' }, true, 'EUR'), 'GBP');
  assert.equal(fixtureGameCurrency({}, true, 'EUR'), 'USD');
  assert.equal(fixtureGameCurrency({}, false, 'EUR'), 'EUR');
});

test('assertFixtureName throws UsageError for an unknown fixture and passes a known one', () => {
  assert.throws(() => assertFixtureName('nope'), (e) => e.name === 'UsageError');
  assert.doesNotThrow(() => assertFixtureName('active-game'));
});

// --- payments, unstamped games, account currency, per-fixture settings ---
import { buildFixtureFromSpec, PAYMENT_METHOD_KEYS } from '../lib/fixtures.mjs';

const specOf = (extra = {}, gameExtra = {}, playerExtra = {}) => ({
  savedPlayers: [{ name: 'Ann', methods: { venmo: '@ann' }, defaultMethod: 'venmo' }],
  games: [
    {
      name: 'G', date: '-1d', status: 'completed', ...gameExtra,
      players: [{ name: 'Ann', saved: true, buyin: 10, cashout: 10, methods: { zelle: 'a@b.c' }, defaultMethod: 'zelle', ...playerExtra }],
    },
  ],
  ...extra,
});

test('PAYMENT_METHOD_KEYS lists the 7 app keys', () => {
  assert.deepEqual([...PAYMENT_METHOD_KEYS].sort(),
    ['applecash', 'cash', 'cashapp', 'other', 'paypal', 'venmo', 'zelle']);
});

test('methods and defaultMethod pass through to game players and saved players', () => {
  const { games, savedPlayers } = buildFixtureFromSpec('t', specOf(), now, 'USD');
  assert.deepEqual(games[0].players[0].methods, { zelle: 'a@b.c' });
  assert.equal(games[0].players[0].defaultMethod, 'zelle');
  assert.deepEqual(savedPlayers[0].methods, { venmo: '@ann' });
  assert.equal(savedPlayers[0].defaultMethod, 'venmo');
  assert.deepEqual(toFirestoreGame(games[0]).players[0].methods, { zelle: 'a@b.c' });
});

test('an unknown method key or defaultMethod throws', () => {
  assert.throws(() => buildFixtureFromSpec('t', specOf({}, {}, { methods: { bitcoin: 'x' } }), now), /bitcoin/);
  assert.throws(() => buildFixtureFromSpec('t', specOf({}, {}, { defaultMethod: 'bitcoin' }), now), /bitcoin/);
  const bad = specOf();
  bad.savedPlayers[0].methods = { nope: 'x' };
  assert.throws(() => buildFixtureFromSpec('t', bad, now), /nope/);
});

test('unstamped game has no currency key; others stay stamped', () => {
  const spec = specOf();
  spec.games.push({ ...spec.games[0], name: 'H', unstamped: true });
  const { games } = buildFixtureFromSpec('t', spec, now, 'EUR');
  const docs = games.map(toFirestoreGame);
  assert.equal(docs[0].currency, 'USD');
  assert.equal('currency' in docs[1], false);
});

test('fixture cashUnit / imbalanceTolerance override the defaults; absent keeps 5 / 2.5', () => {
  const { games } = buildFixtureFromSpec('t', specOf({ cashUnit: 1, imbalanceTolerance: 0 }), now);
  assert.equal(games[0].cashUnit, 1);
  assert.equal(games[0].imbalanceTolerance, 0);
  const d = buildFixtureFromSpec('t', specOf(), now).games[0];
  assert.equal(d.cashUnit, 5);
  assert.equal(d.imbalanceTolerance, 2.5);
});

test('account is returned; a bad account currency throws', () => {
  assert.deepEqual(buildFixtureFromSpec('t', specOf({ account: { currency: 'EUR' } }), now).account, { currency: 'EUR' });
  assert.equal(buildFixtureFromSpec('t', specOf(), now).account, null);
  assert.throws(() => buildFixtureFromSpec('t', specOf({ account: { currency: 'XXX' } }), now), /XXX/);
});

// --- Task 12: payments, unstamped and jpy-large fixtures (asserted on the BUILT output) ---
const built = (name) => {
  const b = buildFixture(name, now);
  return { ...b, docs: b.games.map(toFirestoreGame) };
};
const completedNewestFirst = (games) => newestFirst(games);
const savedLinked = (games, spId) =>
  completedNewestFirst(games).filter((g) => g.players.some((p) => p.savedPlayerId === spId));

test('payments: USD, no account, every game completed and balanced', () => {
  const { games, account } = built('payments');
  assert.equal(account, null);
  assert.ok(games.every((g) => g.status === 'completed'));
  assert.ok(games.every((g) => g.currency === 'USD'));
  for (const g of games) assert.equal(sum(g.transactions, 'cashout'), pot(g), g.name);
});

test('payments: one saved player in 12+ completed games, oldest ones beyond the 10 newest', () => {
  const { games, savedPlayers } = built('payments');
  const order = completedNewestFirst(games);
  const counts = savedPlayers.map((sp) => [sp, savedLinked(games, sp.id)]);
  const [pat, patGames] = counts.sort((a, b) => b[1].length - a[1].length)[0];
  assert.ok(patGames.length >= 12, `${pat.name} has ${patGames.length}`);
  const beyond = patGames.filter((g) => order.indexOf(g) >= 10);
  assert.ok(beyond.length >= 2, 'at least 2 of the heavy saved player games sit past the free-tier 10');
});

test('payments: 2+ saved: true players carry methods in their game entries (not inherited)', () => {
  const { docs } = built('payments');
  const withMethods = new Set();
  for (const d of docs)
    for (const p of d.players)
      if (p.savedPlayerId && p.methods && Object.keys(p.methods).length) withMethods.add(p.savedPlayerId);
  assert.ok(withMethods.size >= 2, [...withMethods].join());
});

test('payments: link-payment cases NoPay (saved, no methods) and OtherPay (saved paypal)', () => {
  const { games, savedPlayers } = built('payments');
  const newestUnsaved = (name) =>
    completedNewestFirst(games)
      .flatMap((g) => g.players.filter((p) => p.name === name && !p.savedPlayerId))[0];
  const noPay = savedPlayers.find((sp) => sp.name === 'NoPay');
  const otherPay = savedPlayers.find((sp) => sp.name === 'OtherPay');
  assert.ok(noPay && otherPay);
  assert.equal(noPay.methods, undefined);
  assert.ok(otherPay.methods.paypal);
  assert.ok(newestUnsaved('NoPay').methods.venmo);
  assert.ok(newestUnsaved('OtherPay').methods.venmo);
});

test('payments: exactly one saved player (Ghost) is in no game', () => {
  const { games, savedPlayers } = built('payments');
  const unlinked = savedPlayers.filter((sp) => savedLinked(games, sp.id).length === 0);
  assert.deepEqual(unlinked.map((sp) => sp.name), ['Ghost']);
});

test('payments: a saved player whose 2+ completed games are all older than 365 days (1 year range disabled)', () => {
  const { games, savedPlayers } = built('payments');
  const cutoff = now.getTime() - 365 * DAY;
  const old = savedPlayers.filter((sp) => {
    const gs = savedLinked(games, sp.id);
    return gs.length >= 2 && gs.every((g) => g.date.getTime() < cutoff);
  });
  assert.deepEqual(old.map((sp) => sp.name), ['Olde']);
});

test('payments: second-link-asks setup, Mike (newest venmo, 2+ games) and Mikey (newest paypal) unsaved', () => {
  const { games, docs } = built('payments');
  const entries = (name) =>
    completedNewestFirst(games).flatMap((g) => g.players.filter((p) => p.name === name).map((p) => ({ g, p })));
  const mike = entries('Mike');
  const mikey = entries('Mikey');
  assert.ok(mike.length >= 2 && mikey.length >= 1);
  for (const { p } of [...mike, ...mikey]) assert.equal(p.savedPlayerId, undefined);
  assert.ok(mike[0].p.methods.venmo);
  assert.ok(mikey[0].p.methods.paypal);
  assert.ok(!docs.some((d) => d.players.some((p) => p.name === 'Mike' && p.savedPlayerId)));
  // neither is a saved player, so the tester can save Mike and link him first
  assert.ok(!built('payments').savedPlayers.some((sp) => sp.name === 'Mike' || sp.name === 'Mikey'));
});

test('unstamped: EUR account, exactly one completed game with no currency key, one EUR-stamped', () => {
  const { games, docs, account } = built('unstamped');
  assert.equal(account.currency, 'EUR');
  const done = docs.filter((d) => d.status === 'completed');
  assert.equal(done.filter((d) => !('currency' in d)).length, 1);
  assert.equal(done.filter((d) => d.currency === 'EUR').length, 1);
  assert.equal(done.length, games.length);
});

test('jpy-large: JPY account, cashUnit 100, tolerance 250, every game stamped JPY', () => {
  const { games, docs, account } = built('jpy-large');
  assert.equal(account.currency, 'JPY');
  for (const g of games) {
    assert.equal(g.cashUnit, 100);
    assert.equal(g.imbalanceTolerance, 250);
    assert.equal(g.status, 'completed');
  }
  for (const d of docs) assert.equal(d.currency, 'JPY');
});

test('jpy-large: each pot 300k..3M, total over 10M, balanced within 250, amounts in whole units of 100', () => {
  const { games } = built('jpy-large');
  let total = 0;
  for (const g of games) {
    const p = pot(g);
    total += p;
    assert.ok(p >= 300000 && p <= 3000000, `${g.name} pot ${p}`);
    assert.ok(Math.abs(sum(g.transactions, 'cashout') - p) <= 250, g.name);
    assert.ok(g.transactions.every((t) => t.amount % 100 === 0), g.name);
  }
  assert.ok(total > 10000000, `total ${total}`);
});

test('jpy-large: one saved player whose running net swings past +/-2000', () => {
  const { games, savedPlayers } = built('jpy-large');
  const hits = savedPlayers.filter((sp) => {
    let run = 0, hi = 0, lo = 0;
    for (const g of [...completedNewestFirst(games)].reverse()) {
      const p = g.players.find((q) => q.savedPlayerId === sp.id);
      if (!p) continue;
      const mine = g.transactions.filter((t) => t.playerId === p.id);
      run += sum(mine, 'cashout') - sum(mine, 'buyin');
      hi = Math.max(hi, run);
      lo = Math.min(lo, run);
    }
    return hi > 2000 && lo < -2000;
  });
  assert.ok(hits.length >= 1);
});

// --- Pre-F wrap-up: net-crosses-zero and sparse-host ---

/** Running net after each completed game, oldest first, for the player with this name. */
const runningNet = (games, name) => {
  const done = games.filter((g) => g.status === 'completed').sort((a, b) => a.date - b.date);
  let net = 0;
  const out = [];
  for (const g of done) {
    const p = g.players.find((x) => x.name === name);
    if (!p) continue;
    const mine = g.transactions.filter((t) => t.playerId === p.id);
    net += sum(mine, 'cashout') - sum(mine, 'buyin');
    out.push(net);
  }
  return out;
};

test('net-crosses-zero: Rise crosses up, Fall crosses down', () => {
  const { games } = buildFixture('net-crosses-zero', now);
  const rise = runningNet(games, 'Rise');
  const fall = runningNet(games, 'Fall');
  assert.ok(rise.length >= 4 && fall.length >= 4);
  const firstNeg = rise.findIndex((v) => v < 0);
  assert.ok(firstNeg >= 0 && rise.slice(firstNeg + 1).some((v) => v > 0), `Rise ${rise}`);
  assert.ok(rise[rise.length - 1] > 0, `Rise ends ${rise}`);
  const firstPos = fall.findIndex((v) => v > 0);
  assert.ok(firstPos >= 0 && fall.slice(firstPos + 1).some((v) => v < 0), `Fall ${fall}`);
  assert.ok(fall[fall.length - 1] < 0, `Fall ends ${fall}`);
  for (const g of games) {
    assert.equal(g.status, 'completed');
    assert.equal(g.currency, 'USD');
    assert.ok(g.date >= new Date(now.getTime() - 135 * DAY), g.name);
  }
});

// sparse-host predates the QA account (created mid-Jul 2026), unlike history-15. That is fine:
// it exists only so GAMES / MONTH reads <0.1 (1 game over ~24 months). HOSTING SINCE may look odd.
test('sparse-host: one completed game 600 to 730 days back', () => {
  const { games, savedPlayers } = buildFixture('sparse-host', now);
  assert.equal(games.length, 1);
  assert.equal(games[0].status, 'completed');
  const age = (now - games[0].date) / DAY;
  assert.ok(age >= 600 && age <= 730, `age ${age}`);
  assert.equal(savedPlayers.length, 3);
});

const doneSpec = {
  savedPlayers: [],
  games: [{
    name: 'Live', date: '-3h', status: 'active',
    players: [{ name: 'A', buyin: 100, cashout: 150, done: true }, { name: 'B', buyin: 100 }],
  }],
};

test('done marks a cashed-out player in an active game', () => {
  const [g] = buildFixtureFromSpec('t', doneSpec, now).games;
  const [a, b] = g.players;
  const cashout = g.transactions.find((t) => t.playerId === a.id && t.type === 'cashout');
  assert.ok(a.completedAt instanceof Date);
  assert.equal(a.completedAt.getTime(), cashout.timestamp.getTime());
  assert.equal(b.completedAt, undefined);
});

test('toFirestoreGame keeps completedAt for a done player', () => {
  const [g] = buildFixtureFromSpec('t', doneSpec, now).games;
  assert.notEqual(toFirestoreGame(g).players[0].completedAt, undefined);
});

// ---- store-demo (2.1.0 store screenshots) ----
const STORE_SIX = ['Daniel', 'Wolfgang', 'Phil', 'Doyle', 'Maria', 'Johnny'];
const netsOf = (g) => {
  const out = {};
  for (const p of g.players) {
    const mine = g.transactions.filter((t) => t.playerId === p.id);
    out[p.name] = sum(mine, 'cashout') - sum(mine, 'buyin');
  }
  return out;
};

test('store-demo: completed games balance, the active game has money on the table, all in $5 units', () => {
  const spec = readFixtureSpec('store-demo');
  for (const g of spec.games) {
    const b = g.players.reduce((s, p) => s + p.buyin, 0);
    const c = g.players.reduce((s, p) => s + (p.cashout ?? 0), 0);
    if (g.status === 'completed') assert.equal(b, c, `${g.name} ${g.date} balances`);
    // Slide 4's "To cash out" reads pot minus cash-outs: $400 still on the table.
    else assert.equal(b - c, 400, `${g.name} active: to cash out`);
    for (const p of g.players) {
      assert.equal(p.buyin % 5, 0);
      assert.equal((p.cashout ?? 0) % 5, 0);
    }
  }
});

test('store-demo: 15 completed games, one active, six saved players with handles', () => {
  const { games, savedPlayers } = buildFixture('store-demo', now);
  assert.equal(games.filter((g) => g.status === 'completed').length, 15);
  assert.equal(games.filter((g) => g.status === 'active').length, 1);
  assert.deepEqual(savedPlayers.map((p) => p.name).sort(), [...STORE_SIX].sort());
  assert.ok(savedPlayers.every((p) => p.defaultMethod !== undefined));
});

test('store-demo: Doyle leads and carries a win streak into Friday Night Poker', () => {
  const { games } = buildFixture('store-demo', now);
  const done = newestFirst(games);
  const totals = {};
  for (const g of done) for (const [n, v] of Object.entries(netsOf(g))) totals[n] = (totals[n] ?? 0) + v;
  const leader = Object.entries(totals).sort((a, b) => b[1] - a[1])[0][0];
  assert.equal(leader, 'Doyle');
  for (const g of done.slice(0, 4)) assert.ok(netsOf(g).Doyle > 0, `Doyle wins ${g.date.toISOString()}`);
  const others = Object.entries(totals).filter(([n]) => n !== 'Doyle').map(([, v]) => v);
  assert.ok(others.some((v) => v < 0) && others.some((v) => v > 0));
});

test('store-demo: pot sizes vary', () => {
  const pots = newestFirst(buildFixture('store-demo', now).games).map(pot);
  assert.ok(Math.min(...pots) <= 600 && Math.max(...pots) >= 2000);
  assert.ok(Math.max(...pots) - Math.min(...pots) >= 1400);
});

test('store-demo: active game for slides 4 and 5', () => {
  const active = readFixtureSpec('store-demo').games.filter((g) => g.status === 'active');
  assert.equal(active.length, 1);
  const [g] = active;
  assert.equal(g.name, 'Friday Night Poker');
  assert.equal(g.date, '-3h');
  assert.deepEqual(
    g.players.map((p) => [p.name, p.buyin, p.cashout ?? null, p.done === true, p.saved === true]),
    [
      ['Daniel', 400, null, false, true],
      ['Wolfgang', 300, null, false, true],
      ['Phil', 200, 420, true, true],
      ['Doyle', 500, 700, true, true],
      ['Maria', 400, 580, true, true],
      ['Johnny', 300, 0, true, true],
    ],
  );
  const sp = Object.fromEntries(readFixtureSpec('store-demo').savedPlayers.map((p) => [p.name, p]));
  const expect = {
    Daniel: [{ venmo: '@daniel-poker' }, 'venmo'],
    Wolfgang: [{ paypal: 'wolfgangpoker' }, 'paypal'],
    Phil: [{ zelle: '(123)456-7890' }, 'zelle'],
    Doyle: [{ venmo: '@doylethewhale' }, 'venmo'],
    Maria: [{ venmo: '@mariahluvpoker' }, 'venmo'],
    Johnny: [{ cash: '' }, 'cash'],
  };
  for (const [n, [methods, def]] of Object.entries(expect)) {
    assert.deepEqual(sp[n].methods, methods, n);
    assert.equal(sp[n].defaultMethod, def, n);
    const gp = g.players.find((p) => p.name === n);
    assert.deepEqual(gp.methods, methods, `${n} game player`);
    assert.equal(gp.defaultMethod, def, `${n} game player`);
  }
});

// Exact minimum payments: non-zero players minus the most disjoint zero-sum groups (subset DP over cents).
function exactMinPayments(nets) {
  const v = nets.map((x) => Math.round(x * 100)).filter((x) => x !== 0);
  const full = (1 << v.length) - 1;
  const total = new Array(full + 1).fill(0);
  const groups = new Array(full + 1).fill(0);
  for (let m = 1; m <= full; m++) {
    const low = m & -m;
    total[m] = total[m ^ low] + v[31 - Math.clz32(low)];
    let best = 0;
    for (let t = m; t; t &= t - 1) best = Math.max(best, groups[m ^ (t & -t)]);
    groups[m] = best + (total[m] === 0 ? 1 : 0);
  }
  return v.length - groups[full];
}

// The greedy fallback (port of tools/milp-probe/greedy-vs-milp.mjs): largest debtor pays largest creditor.
function greedyPayments(nets) {
  const cents = nets.map((x) => Math.round(x * 100));
  const debts = cents.filter((x) => x < 0).map((x) => -x).sort((a, b) => b - a);
  const credits = cents.filter((x) => x > 0).sort((a, b) => b - a);
  let d = 0;
  let c = 0;
  let count = 0;
  while (d < debts.length && c < credits.length) {
    const amount = Math.min(debts[d], credits[c]);
    debts[d] -= amount;
    credits[c] -= amount;
    count++;
    if (debts[d] === 0) d++;
    if (credits[c] === 0) c++;
  }
  return count;
}

test('store-demo: Poker Night settles in 4 payments where greedy needs 6', () => {
  const g = buildFixture('store-demo', now).games.find((x) => x.name === 'Poker Night');
  assert.ok(g, 'Poker Night exists');
  assert.equal(g.players.length, 7);
  const nets = Object.values(netsOf(g));
  assert.ok(nets.every((n) => n !== 0));
  assert.equal(exactMinPayments(nets), 4);
  assert.equal(greedyPayments(nets), 6);
});

test('store-demo: only the active game and Poker Night carry an activity log', () => {
  const { games } = buildFixture('store-demo', now);
  assert.deepEqual(games.filter((g) => g.activity).map((g) => g.name).sort(), ['Friday Night Poker', 'Poker Night']);
  assert.ok(games.find((g) => g.status === 'active').activity);
});

test('activity log follows the spec: added, rebuys, cash-outs, done, completed', () => {
  const { games } = buildFixture('store-demo', now);
  const active = games.find((g) => g.status === 'active');
  const wolf = active.activity.filter((e) => e.playerName === 'Wolfgang').map((e) => [e.kind, e.from, e.to]);
  assert.deepEqual(wolf, [['player_added', undefined, 100], ['buyin_set', 100, 200], ['buyin_set', 200, 300]]);
  const phil = active.activity.filter((e) => e.playerName === 'Phil').map((e) => e.kind);
  assert.deepEqual(phil, ['player_added', 'cashout_set', 'player_done']);
  const johnny = active.activity.filter((e) => e.playerName === 'Johnny').map((e) => e.kind);
  assert.ok(!johnny.includes('cashout_set'), 'a $0 cash-out logs no cashout_set');
  assert.ok(johnny.includes('player_done'));
  assert.ok(active.activity.every((e, i, a) => i === 0 || a[i - 1].at <= e.at), 'entries in time order');
  assert.ok(active.activity.every((e) => e.playerId && active.players.some((p) => p.id === e.playerId)));
  assert.equal(new Set(active.activity.map((e) => e.id)).size, active.activity.length, 'ids unique');
  const night = games.find((g) => g.name === 'Poker Night');
  assert.equal(night.activity.at(-1).kind, 'game_completed');
  assert.equal(night.activity.at(-1).playerId, undefined);
  assert.ok(!night.activity.some((e) => e.kind === 'player_done'), 'completed games log no player_done');
});

test('buyinSteps must end at buyin', () => {
  const spec = {
    savedPlayers: [],
    games: [{ name: 'x', date: '-1d', status: 'completed', activity: true,
      players: [{ name: 'A', buyin: 100, buyinSteps: [50, 90], cashout: 100 }] }],
  };
  assert.throws(() => buildFixtureFromSpec('t', spec, now), /buyinSteps/);
});

test('toFirestoreGame keeps activity', () => {
  const g = buildFixture('store-demo', now).games.find((x) => x.status === 'active');
  assert.equal(toFirestoreGame(g).activity.length, g.activity.length);
});
