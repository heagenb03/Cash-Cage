import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../lib/seed.mjs';

// Records every Firestore call in order. Only the methods seed actually uses.
function fakeCtx(docCurrency = 'USD') {
  const calls = [];
  const ref = (path) => ({
    get: async () => ({ exists: true, data: () => ({ currency: docCurrency }) }),
    update: async (v) => calls.push(['update', path, v]),
    collection: (c) => ({ doc: (id) => ref(`${path}/${c}/${id}`) }),
  });
  const db = {
    collection: (c) => ({ doc: (id) => ref(`${c}/${id}`) }),
    batch: () => ({
      set: (r, v) => calls.push(['set', v]),
      commit: async () => calls.push(['commit']),
    }),
    runTransaction: async (fn) =>
      fn({ get: async () => ({ exists: false, data: () => ({}) }), set: () => calls.push(['txset']) }),
  };
  const FieldValue = { serverTimestamp: () => 'TS' };
  return { calls, ctx: { db, uid: 'u', FieldValue, status: async () => ({}) } };
}

test('seed with no account block never updates the user doc', async () => {
  const { calls, ctx } = fakeCtx('EUR');
  await seed(ctx, ['active-game']);
  assert.equal(calls.some((c) => c[0] === 'update'), false);
  assert.ok(calls.some((c) => c[0] === 'commit'));
  // Active game is stamped with the user doc's currency.
  const sets = calls.filter((c) => c[0] === 'set').map((c) => c[1]);
  assert.ok(sets.some((d) => d.status === 'active' && d.currency === 'EUR'));
});

test('seed rejects an unknown fixture before any Firestore call', async () => {
  const { calls, ctx } = fakeCtx();
  await assert.rejects(() => seed(ctx, ['nope']), /unknown fixture/);
  assert.deepEqual(calls, []);
});

test('seed writes the fixture account currency before the games and builds with it', async () => {
  const { calls, ctx } = fakeCtx('USD');
  await seed(ctx, ['active-game'], {
    spec: {
      account: { currency: 'EUR' },
      savedPlayers: [{ name: 'Ann' }],
      games: [
        { name: 'A', date: '0d', status: 'active', players: [{ name: 'Ann', saved: true, buyin: 10 }] },
      ],
    },
  });
  const updateIdx = calls.findIndex((c) => c[0] === 'update');
  const commitIdx = calls.findIndex((c) => c[0] === 'commit');
  assert.ok(updateIdx >= 0 && updateIdx < commitIdx, 'user doc updated before games committed');
  assert.deepEqual(calls[updateIdx][2], { currency: 'EUR' });
  assert.equal(calls.find((c) => c[0] === 'set')[1].currency, 'EUR');
});

test('a bad fixture account currency throws before any write', async () => {
  const { calls, ctx } = fakeCtx('USD');
  await assert.rejects(
    () => seed(ctx, ['active-game'], { spec: { account: { currency: 'ZZZ' }, savedPlayers: [], games: [] } }),
    /ZZZ/,
  );
  assert.equal(calls.some((c) => c[0] === 'update' || c[0] === 'commit'), false);
});
