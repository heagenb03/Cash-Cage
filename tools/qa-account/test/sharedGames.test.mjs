import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteSharedGamesForOwner } from '../lib/sharedGames.mjs';

/** A fake Firestore holding /sharedGames docs as { id, ownerUid }; the where() filter is applied for real. */
function fakeDb(docs) {
  const log = { collections: [], wheres: [], batches: [] };
  const db = {
    log,
    collection(name) {
      log.collections.push(name);
      return {
        where(field, op, value) {
          log.wheres.push([field, op, value]);
          return {
            async get() {
              const hits = docs.filter((d) => op === '==' && d[field] === value);
              return { empty: hits.length === 0, size: hits.length, docs: hits.map((d) => ({ ref: d.id })) };
            },
          };
        },
      };
    },
    batch() {
      const deleted = [];
      return {
        delete: (ref) => deleted.push(ref),
        async commit() {
          log.batches.push(deleted);
        },
      };
    },
  };
  return db;
}

test('deletes only the owner\'s share docs, querying sharedGames by ownerUid, and returns the count', async () => {
  const db = fakeDb([
    { id: 's1', ownerUid: 'u1' },
    { id: 's2', ownerUid: 'other' },
    { id: 's3', ownerUid: 'u1' },
  ]);
  assert.equal(await deleteSharedGamesForOwner(db, 'u1'), 2);
  assert.deepEqual(db.log.collections, ['sharedGames']);
  assert.deepEqual(db.log.wheres, [['ownerUid', '==', 'u1']]);
  assert.deepEqual(db.log.batches.flat().sort(), ['s1', 's3']);
});

test('401 docs go in two batches of 400 and 1', async () => {
  const db = fakeDb(Array.from({ length: 401 }, (_, i) => ({ id: `s${i}`, ownerUid: 'u1' })));
  assert.equal(await deleteSharedGamesForOwner(db, 'u1'), 401);
  assert.deepEqual(db.log.batches.map((b) => b.length), [400, 1]);
});

test('no share docs: returns 0 and commits no batch', async () => {
  const db = fakeDb([{ id: 's2', ownerUid: 'other' }]);
  assert.equal(await deleteSharedGamesForOwner(db, 'u1'), 0);
  assert.equal(db.log.batches.length, 0);
});

for (const bad of ['', undefined, null, 42]) {
  test(`refuses uid ${JSON.stringify(bad)} before querying`, async () => {
    const db = fakeDb([{ id: 's1', ownerUid: '' }]);
    await assert.rejects(deleteSharedGamesForOwner(db, bad));
    assert.equal(db.log.collections.length, 0);
  });
}
