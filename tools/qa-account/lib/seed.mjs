import { readFixtureSpec, buildFixtureFromSpec, toFirestoreGame, accountCurrencyFrom } from './fixtures.mjs';

/**
 * Seed a fixture into the QA account. ctx.status is injected (qa.mjs passes its own).
 * The fixture is fully built (and so validated) before any write; a fixture `account.currency`
 * is written to the user doc BEFORE the games and becomes the accountCurrency for the build.
 * `opts.spec` is a test seam: a spec object used instead of reading the fixture file.
 */
export async function seed(ctx, [name], opts = {}) {
  const { db, uid, FieldValue, status } = ctx;
  // An unknown fixture is a usage error before any Firestore call, read or write.
  const spec = opts.spec ?? readFixtureSpec(name);
  const userRef = db.collection('users').doc(uid);
  const docCurrency = accountCurrencyFrom((await userRef.get()).data()?.currency);
  const accountCurrency = spec.account?.currency ?? docCurrency;
  const { games, savedPlayers, account } = buildFixtureFromSpec(name, spec, new Date(), accountCurrency);
  if (account) await userRef.update({ currency: account.currency });
  const batch = db.batch();
  for (const g of games) {
    batch.set(userRef.collection('games').doc(g.id), {
      ...toFirestoreGame(g),
      syncedAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();

  const savedRef = userRef.collection('savedPlayers').doc('list');
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(savedRef);
    const data = snap.exists ? snap.data() : {};
    const byId = new Map((Array.isArray(data.players) ? data.players : []).map((p) => [p.id, p]));
    for (const p of savedPlayers) byId.set(p.id, p);
    // Keep other tombstones; drop any for the ids being seeded so the union merge keeps them.
    const tombstones = { ...(data.tombstones ?? {}) };
    for (const p of savedPlayers) delete tombstones[p.id];
    tx.set(savedRef, {
      players: [...byId.values()],
      tombstones,
      syncedAt: FieldValue.serverTimestamp(),
    });
  });
  return { seeded: name, gamesWritten: games.length, savedPlayersMerged: savedPlayers.length, ...(await status(ctx)) };
}
