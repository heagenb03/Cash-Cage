#!/usr/bin/env node
// QA account admin tool. Run from the repo root in Git Bash:
//   env -u GOOGLE_APPLICATION_CREDENTIALS node tools/qa-account/qa.mjs <command> [args]
import { getAdmin } from './lib/admin.mjs';
import { resolveQaUid, QA_EMAIL, UsageError } from './lib/lock.mjs';
import { tierFields, parseDays, DELETE } from './lib/tier.mjs';
import { buildFixture, toFirestoreGame } from './lib/fixtures.mjs';

const toIso = (v) => (v && typeof v.toDate === 'function' ? v.toDate().toISOString() : v ?? null);

async function status(ctx) {
  const { db, uid } = ctx;
  const userRef = db.collection('users').doc(uid);
  const [userSnap, gamesAgg, savedSnap] = await Promise.all([
    userRef.get(),
    userRef.collection('games').count().get(),
    userRef.collection('savedPlayers').doc('list').get(),
  ]);
  const u = userSnap.data() ?? {};
  const saved = savedSnap.exists ? savedSnap.data()?.players ?? [] : [];
  return {
    uid,
    email: QA_EMAIL,
    tier: u.tier ?? null,
    trialEndsAt: toIso(u.trialEndsAt),
    proSince: toIso(u.proSince),
    currency: u.currency ?? null,
    games: gamesAgg.data().count,
    savedPlayers: saved.length,
  };
}

/** Map tool-level values to Firestore admin values (DELETE -> FieldValue.delete()). */
function toAdminUpdate(fields, FieldValue) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) out[k] = v === DELETE ? FieldValue.delete() : v;
  return out;
}

async function tier(ctx, [state, daysArg]) {
  const { db, uid, FieldValue } = ctx;
  const userRef = db.collection('users').doc(uid);
  const snap = await userRef.get();
  if (!snap.exists) throw new Error(`user doc users/${uid} does not exist`);
  const existing = snap.data()?.proSince;
  const existingProSince = existing?.toDate?.() ?? existing ?? null;
  // tierFields throws UsageError on a bad state or days, before anything is written.
  const fields = tierFields(state, { now: new Date(), days: parseDays(daysArg), existingProSince });
  await userRef.update({
    ...toAdminUpdate(fields, FieldValue),
    tierUpdatedAt: FieldValue.serverTimestamp(),
  });
  return status(ctx);
}

async function seed(ctx, [name]) {
  const { db, uid, FieldValue } = ctx;
  // buildFixture throws UsageError on an unknown fixture, before anything is written.
  const { games, savedPlayers } = buildFixture(name, new Date());
  const userRef = db.collection('users').doc(uid);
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

const COMMANDS = {
  seed: async (ctx, args) => seed(ctx, args),
  status: async (ctx) => status(ctx),
  tier: async (ctx, args) => tier(ctx, args),
};

async function main(argv) {
  const [cmd, ...args] = argv;
  const run = COMMANDS[cmd];
  if (!run) {
    throw new UsageError(`usage: qa.mjs <${Object.keys(COMMANDS).join('|')}> [args]`);
  }
  const admin = getAdmin();
  const uid = await resolveQaUid(admin.auth, admin.projectId);
  const result = await run({ ...admin, uid, status }, args);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

main(process.argv.slice(2)).catch((err) => {
  process.stderr.write(`${err?.name ?? 'Error'}: ${err?.message ?? err}\n`);
  process.exit(1);
});
