#!/usr/bin/env node
import { existsSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { QA_ACCOUNTS } from '../qa-account/lib/lock.mjs';
import { getReadOnlyDb } from './lib/admin.mjs';
import {
  EXCLUSIONS_PATH,
  ExclusionsMissingError,
  buildCandidates,
  isExcluded,
  loadExclusions,
} from './lib/exclusions.mjs';
import { computeFirestoreMetrics } from './lib/firestoreMetrics.mjs';

// Mirrors FREE_SAVED_CAP in frontend/services/savedPlayersService.ts
const SAVED_CAP = 15;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function formatOutput(metrics, excludedCount, version) {
  const win = metrics[0]?.window ?? { from: null, to: null };
  const list = {
    id: 'exclusions.list',
    value: excludedCount,
    window: { ...win },
    def: 1,
    source: 'firestore',
    breakdown: { version },
  };
  return { metrics: [...metrics, list], excludedCount, exclusionsVersion: version };
}

export function parseArgs(argv) {
  const out = { to: undefined, from: undefined, newSince: undefined, candidates: false, force: false };
  const date = (flag, v) => {
    if (!DATE_RE.test(v ?? '')) throw new Error(`${flag} needs a YYYY-MM-DD date`);
    return v;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--to') out.to = date(a, argv[++i]);
    else if (a === '--from') out.from = date(a, argv[++i]);
    else if (a === '--new-since') out.newSince = date(a, argv[++i]);
    else if (a === '--candidates') out.candidates = true;
    else if (a === '--force') out.force = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (out.from && out.to && out.from > out.to) throw new Error('--from must not be after --to');
  if (!out.candidates && !out.to) throw new Error('--to YYYY-MM-DD is required');
  return out;
}

async function readUsers(db) {
  const snap = await db.collection('users').get();
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
}

async function runCandidates(args) {
  if (existsSync(EXCLUSIONS_PATH) && !args.force) {
    throw new Error('exclusions.local.json already exists; pass --force to overwrite');
  }
  const users = await readUsers(getReadOnlyDb());
  const cand = buildCandidates(users, { qaEmails: Object.values(QA_ACCOUNTS) });
  writeFileSync(EXCLUSIONS_PATH, `${JSON.stringify(cand, null, 2)}\n`);
  console.log(JSON.stringify({ written: EXCLUSIONS_PATH, count: cand.emails.length }));
}

async function runMetrics(args) {
  const ex = loadExclusions();
  const db = getReadOnlyDb();
  const all = await readUsers(db);
  const users = all.filter((u) => !isExcluded(u, ex));
  const gamesByUid = {};
  const savedCountByUid = {};
  for (const u of users) {
    const g = await db.collection('users').doc(u.uid).collection('games').get();
    gamesByUid[u.uid] = g.docs.map((d) => d.data());
    const s = await db.collection('users').doc(u.uid).collection('savedPlayers').doc('list').get();
    const players = s.exists ? s.data()?.players : null;
    savedCountByUid[u.uid] = Array.isArray(players) ? players.length : 0;
  }
  const metrics = computeFirestoreMetrics(
    { users, gamesByUid, savedCountByUid },
    { to: args.to, from: args.from, newSince: args.newSince, savedCap: SAVED_CAP },
  );
  console.log(JSON.stringify(formatOutput(metrics, all.length - users.length, ex.version), null, 2));
}

async function main() {
  try {
    let args;
    try {
      args = parseArgs(process.argv.slice(2));
    } catch (e) {
      console.error(e.message);
      process.exit(2);
    }
    if (args.candidates) await runCandidates(args);
    else await runMetrics(args);
  } catch (err) {
    if (err instanceof ExclusionsMissingError) {
      console.error(err.message);
      console.error(
        'Run: node firestore.mjs --candidates, then have Heagen review tools/metrics/exclusions.local.json',
      );
      process.exit(2);
    }
    console.error(err?.message ?? 'Unknown error');
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
