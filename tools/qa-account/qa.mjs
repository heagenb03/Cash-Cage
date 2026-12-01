#!/usr/bin/env node
// QA account admin tool. Run from the repo root in Git Bash:
//   env -u GOOGLE_APPLICATION_CREDENTIALS node --no-warnings tools/qa-account/qa.mjs <command> --account <main|signup1> [args]
// (--no-warnings hides node:sqlite's ExperimentalWarning and firebase-admin's deprecation warnings.)
import { getAdmin } from './lib/admin.mjs';
import { resolveQaUid, QA_ACCOUNTS } from './lib/lock.mjs';
import { parseArgv } from './lib/args.mjs';
import { tierFields, parseDays, DELETE } from './lib/tier.mjs';
import { buildFixture, toFirestoreGame, assertFixtureName, accountCurrencyFrom } from './lib/fixtures.mjs';
import { wipeDevice, preflightDevice } from './lib/deviceStorage.mjs';
import { runWipe, wipeUserDocUpdate } from './lib/wipe.mjs';
import { sharedGamesQuery, deleteSharedGamesForOwner } from './lib/sharedGames.mjs';

const toIso = (v) => (v && typeof v.toDate === 'function' ? v.toDate().toISOString() : v ?? null);

async function status(ctx) {
  const { db, uid, account, email } = ctx;
  const userRef = db.collection('users').doc(uid);
  const [userSnap, gamesAgg, savedSnap, sharedAgg] = await Promise.all([
    userRef.get(),
    userRef.collection('games').count().get(),
    userRef.collection('savedPlayers').doc('list').get(),
    sharedGamesQuery(db, uid).count().get(),
  ]);
  const u = userSnap.data() ?? {};
  const saved = savedSnap.exists ? savedSnap.data()?.players ?? [] : [];
  return {
    uid,
    account,
    email,
    tier: u.tier ?? null,
    trialEndsAt: toIso(u.trialEndsAt),
    proSince: toIso(u.proSince),
    currency: u.currency ?? null,
    games: gamesAgg.data().count,
    savedPlayers: saved.length,
    sharedGames: sharedAgg.data().count,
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
  // An unknown fixture is a usage error before any Firestore call, read or write.
  assertFixtureName(name);
  const userRef = db.collection('users').doc(uid);
  const accountCurrency = accountCurrencyFrom((await userRef.get()).data()?.currency);
  const { games, savedPlayers } = buildFixture(name, new Date(), accountCurrency);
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

const log = (msg) => process.stderr.write(`wipe: ${msg}\n`);

async function wipe(ctx) {
  const { db, uid, FieldValue, label } = ctx;
  const userRef = db.collection('users').doc(uid);
  const steps = [
    // First: refuse before deleting anything if the device is unreachable or signed in to another account.
    ['device preflight', async () => preflightDevice(uid, { log, label })],
    [
      'firestore games',
      async () => {
        const snap = await userRef.collection('games').get();
        for (let i = 0; i < snap.docs.length; i += 400) {
          const batch = db.batch();
          for (const d of snap.docs.slice(i, i + 400)) batch.delete(d.ref);
          await batch.commit();
        }
        log(`deleted ${snap.size} game docs`);
      },
    ],
    [
      'firestore shared games',
      async () => log(`deleted ${await deleteSharedGamesForOwner(db, uid)} share docs`),
    ],
    ['firestore saved players', async () => userRef.collection('savedPlayers').doc('list').delete()],
    [
      'firestore prefs',
      async () => userRef.update(wipeUserDocUpdate(FieldValue)),
    ],
    // Last: with Firestore empty, a device copy left behind would keep showing the games on this device
    // (and push them back on the next edit), so this must not fail quietly.
    ['device storage', async () => wipeDevice(uid, { log, label })],
  ];
  let final;
  await runWipe(steps, {
    log,
    // The app could have flushed a pending save between the preflight's force-stop and the deletes.
    verify: async () => {
      final = await status(ctx);
      if (final.games !== 0 || final.savedPlayers !== 0 || final.sharedGames !== 0) {
        throw new Error(
          `Firestore still has ${final.games} games, ${final.savedPlayers} saved players and ` +
            `${final.sharedGames} share docs`,
        );
      }
    },
  });
  return { wiped: true, ...final };
}

const COMMANDS = {
  wipe: async (ctx) => wipe(ctx),
  seed: async (ctx, args) => seed(ctx, args),
  status: async (ctx) => status(ctx),
  tier: async (ctx, args) => tier(ctx, args),
};

async function main(argv) {
  // Rejects unknown commands, a missing or unknown --account, and wrong argument counts before anything connects.
  const { cmd, account, args } = parseArgv(argv);
  const email = QA_ACCOUNTS[account];
  const run = COMMANDS[cmd];
  const admin = getAdmin();
  const uid = await resolveQaUid(admin.auth, admin.projectId, account);
  const result = await run({ ...admin, uid, account, email, label: `${account} (${email})`, status }, args);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

main(process.argv.slice(2)).catch((err) => {
  process.stderr.write(`${err?.name ?? 'Error'}: ${err?.message ?? err}\n`);
  process.exit(1);
});
