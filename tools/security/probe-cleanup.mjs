#!/usr/bin/env node
// Deletes the 2026-11-17..19 probe accounts from a fixed uid list. Dry run by default.
// Usage: env -u GOOGLE_APPLICATION_CREDENTIALS node tools/security/probe-cleanup.mjs --uids <file> [--write --expect <n>]
//        [--allow-refused <uid> ...]  (full uid of a refused account Heagen approved by name)
// Prints masked emails and uid prefixes only.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { QA_ACCOUNTS } from '../qa-account/lib/lock.mjs';
import { applyOverrides, checkTarget, maskEmail, planRun } from './lib/probeTargets.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EXCLUSIONS = join(HERE, '..', '..', '..', 'CashCage-metrics', 'tools', 'metrics', 'exclusions.local.json');
const PROJECT_ID = 'cashcage-app';

function parseArgs(argv) {
  const a = { uids: null, write: false, expect: null, allow: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--uids') a.uids = argv[++i];
    else if (argv[i] === '--write') a.write = true;
    else if (argv[i] === '--expect') a.expect = Number(argv[++i]);
    else if (argv[i] === '--allow-refused') a.allow.push(argv[++i]);
  }
  return a;
}

function protectedEmails() {
  let data;
  try {
    data = JSON.parse(readFileSync(EXCLUSIONS, 'utf8'));
  } catch {
    return null;
  }
  const list = [...Object.values(QA_ACCOUNTS), ...(Array.isArray(data.emails) ? data.emails : [])];
  return new Set(list.map((e) => String(e).trim().toLowerCase()));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.uids) {
    console.error('Usage: node tools/security/probe-cleanup.mjs --uids <file> [--write --expect <n>] [--allow-refused <uid> ...]');
    return 2;
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error('Unset GOOGLE_APPLICATION_CREDENTIALS (env -u ...); it points at another project.');
    return 2;
  }
  const prot = protectedEmails();
  if (!prot) {
    console.error(`Protected-email list missing or unreadable: ${EXCLUSIONS}`);
    return 2;
  }
  const uids = readFileSync(args.uids, 'utf8').split(/\s+/).filter(Boolean);

  process.env.GOOGLE_CLOUD_QUOTA_PROJECT = PROJECT_ID;
  initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
  const auth = getAuth();
  const db = getFirestore();

  const results = [];
  let gone = 0;
  for (const uid of uids) {
    let u;
    try {
      u = await auth.getUser(uid);
    } catch (e) {
      if (e?.code === 'auth/user-not-found') {
        gone++;
        console.log(`${uid.slice(0, 4)}  already-gone`);
        continue;
      }
      throw e;
    }
    const verdict = checkTarget(
      {
        uid,
        email: u.email,
        emailVerified: u.emailVerified,
        providerIds: u.providerData.map((p) => p.providerId),
        createdMs: Date.parse(u.metadata.creationTime),
        lastSignInMs: u.metadata.lastSignInTime ? Date.parse(u.metadata.lastSignInTime) : null,
      },
      prot,
    );
    results.push({ uid, ok: verdict.ok, reason: verdict.reason });
    console.log(
      `${uid.slice(0, 4)}  ${maskEmail(u.email)}  ${u.metadata.creationTime}  ${verdict.ok ? 'eligible' : 'REFUSED ' + verdict.reason}`,
    );
  }

  const over = applyOverrides(results, args.allow);
  if (over.unknown.length > 0) {
    console.error(`--allow-refused names no refused account: ${over.unknown.map((u) => u.slice(0, 4)).join(', ')}`);
    return 1;
  }
  if (over.forbidden.length > 0) {
    console.error(`--allow-refused cannot lift a protected or Google/Apple refusal: ${over.forbidden.map((u) => u.slice(0, 4)).join(', ')}`);
    return 1;
  }
  results.splice(0, results.length, ...over.results);
  for (const r of results) if (r.overridden) console.log(`${r.uid.slice(0, 4)}  override: ${r.reason} (approved by name)`);
  const eligible = results.filter((r) => r.ok).length;
  console.log(`listed=${uids.length} eligible=${eligible} refused=${results.length - eligible} already-gone=${gone}`);
  const plan = planRun(results, args.expect, args.write);
  if (!args.write) {
    console.log('mode=dry-run');
    return results.length - eligible > 0 ? 1 : 0;
  }
  if (!plan.allowed) {
    console.error(`write refused: ${plan.why}`);
    return 1;
  }

  const c = { shares: 0, users: 0, auth: 0, errors: 0 };
  for (const { uid } of results) {
    try {
      const shares = await db.collection('sharedGames').where('ownerUid', '==', uid).get();
      for (const d of shares.docs) {
        await d.ref.delete();
        c.shares++;
      }
      await db.recursiveDelete(db.doc(`users/${uid}`));
      c.users++;
      await auth.deleteUser(uid);
      c.auth++;
    } catch (e) {
      c.errors++;
      console.error(`${uid.slice(0, 4)}  error: ${e?.code ?? 'unknown'}`);
    }
  }
  console.log(`mode=write shares-deleted=${c.shares} user-trees=${c.users} auth-deleted=${c.auth} errors=${c.errors}`);
  return c.errors > 0 ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error('probe-cleanup failed:', e?.code ?? e?.message ?? 'unknown error');
    process.exit(1);
  },
);
