/**
 * /sharedGames/{shareId} is a top-level collection, so deleting users/{uid}/games leaves every share
 * doc the account created readable by anyone holding its URL. Same query as
 * functions/src/sharedGamesCleanup.ts (the admin SDK bypasses the rules' `allow list: if false`).
 */
const BATCH_SIZE = 400;

/** The owner's share docs as a query. Refuses a missing uid so a bad value can't widen it. */
export function sharedGamesQuery(db, uid) {
  if (typeof uid !== 'string' || uid.length === 0) throw new Error('sharedGames query needs a uid');
  return db.collection('sharedGames').where('ownerUid', '==', uid);
}

/** Delete every /sharedGames doc owned by uid, in batches of 400. Returns how many went. */
export async function deleteSharedGamesForOwner(db, uid) {
  const snap = await sharedGamesQuery(db, uid).get();
  for (let i = 0; i < snap.docs.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const d of snap.docs.slice(i, i + BATCH_SIZE)) batch.delete(d.ref);
    await batch.commit();
  }
  return snap.docs.length;
}
