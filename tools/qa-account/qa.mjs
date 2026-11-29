#!/usr/bin/env node
// QA account admin tool. Run from the repo root in Git Bash:
//   env -u GOOGLE_APPLICATION_CREDENTIALS node tools/qa-account/qa.mjs <command> [args]
import { getAdmin } from './lib/admin.mjs';
import { resolveQaUid, QA_EMAIL, UsageError } from './lib/lock.mjs';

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

const COMMANDS = {
  status: async (ctx) => status(ctx),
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
