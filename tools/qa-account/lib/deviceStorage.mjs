import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localWipeKeys } from './localKeys.mjs';

export const PKG = 'com.heagenb03.CashCage';
const DB = 'databases/RKStorage';
const STAGED = 'databases/RKStorage.qa-tmp';
const SIDECARS = ['-journal', '-wal', '-shm'];
const DEVICE_TMP = '/data/local/tmp/RKStorage';

/** Run adb and return stdout as a Buffer. MSYS_NO_PATHCONV stops Git Bash rewriting /data paths. */
export function realAdb(args) {
  return execFileSync('adb', args, {
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function withDb(dbPath, opts, fn) {
  const db = new DatabaseSync(dbPath, opts);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function assertIntegrity(db) {
  const ok = db.prepare('PRAGMA integrity_check').get();
  if (Object.values(ok)[0] !== 'ok') throw new Error(`integrity_check failed: ${JSON.stringify(ok)}`);
}

/**
 * Delete the given keys from an AsyncStorage SQLite file. Checkpoints a WAL first if one sits
 * beside it, so no edit hides in an un-merged log. Returns the number of rows deleted.
 */
export function removeKeysFromDb(dbPath, keys) {
  return withDb(dbPath, {}, (db) => {
    assertIntegrity(db);
    if (existsSync(`${dbPath}-wal`)) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const del = db.prepare('DELETE FROM catalystLocalStorage WHERE key = ?');
    let removed = 0;
    db.exec('BEGIN');
    for (const k of keys) removed += Number(del.run(k).changes);
    db.exec('COMMIT');
    if (existsSync(`${dbPath}-wal`)) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return removed;
  });
}

/** The uid Firebase Auth has persisted on the device (firebase:authUser:<apiKey>:[DEFAULT]), or null. */
export function signedInUid(dbPath) {
  return withDb(dbPath, { readOnly: true }, (db) => {
    const row = db
      .prepare("SELECT value FROM catalystLocalStorage WHERE key LIKE 'firebase:authUser:%' LIMIT 1")
      .get();
    if (!row) return null;
    try {
      return JSON.parse(row.value)?.uid ?? null;
    } catch {
      return null;
    }
  });
}

function countKeys(dbPath, keys) {
  return withDb(dbPath, { readOnly: true }, (db) => {
    assertIntegrity(db);
    const q = db.prepare('SELECT COUNT(*) AS n FROM catalystLocalStorage WHERE key = ?');
    return keys.reduce((n, k) => n + Number(q.get(k).n), 0);
  });
}

const forceStop = (adb) => adb(['shell', 'am', 'force-stop', PKG]);

function listDb(adb) {
  return adb(['shell', 'run-as', PKG, 'ls', 'databases/']).toString().split(/\s+/).filter(Boolean);
}

/** Pull the db (and any sidecar that has content) into dir; returns the local db path. */
function pullDb(adb, dir, listing) {
  if (!listing.includes('RKStorage')) {
    throw new Error(`no ${DB} on the device (found: ${listing.join(', ') || 'nothing'})`);
  }
  const local = join(dir, 'RKStorage');
  writeFileSync(local, adb(['exec-out', 'run-as', PKG, 'cat', DB]));
  for (const s of SIDECARS) {
    if (!listing.includes(`RKStorage${s}`)) continue;
    const buf = adb(['exec-out', 'run-as', PKG, 'cat', `${DB}${s}`]);
    if (buf.length > 0) writeFileSync(`${local}${s}`, buf);
  }
  return local;
}

function assertSignedInAs(dbPath, uid, label) {
  const who = signedInUid(dbPath);
  if (who === null) throw new Error(`no account signed in on the device; sign in as ${label} first`);
  if (who !== uid) throw new Error(`device is signed in as ${who}, not ${label} (${uid}); refusing`);
}

/** Pulled db copies hold the account's Firebase refresh token, so each one is deleted when done. */
async function inWorkDir(workDir, fn) {
  const dir = mkdtempSync(join(workDir ?? tmpdir(), 'qa-wipe-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Check the device before anything is deleted anywhere: adb reachable, app stopped, storage present,
 * and the QA account (not some other account) signed in.
 */
export async function preflightDevice(uid, { adb = realAdb, workDir, log = () => {}, label = 'the QA account' } = {}) {
  return inWorkDir(workDir, async (dir) => {
    log('device: force-stop app');
    forceStop(adb);
    assertSignedInAs(pullDb(adb, dir, listDb(adb)), uid, label);
  });
}

/**
 * Clear this account's keys from the emulator's AsyncStorage. Force-stops the app first, refuses
 * unless the QA account is the one signed in, swaps the edited db in by rename (a stale handle keeps
 * the old file), and verifies by pulling again afterwards.
 */
export async function wipeDevice(uid, { adb = realAdb, workDir, log = () => {}, label = 'the QA account' } = {}) {
  const keys = localWipeKeys(uid);
  return inWorkDir(workDir, async (dir) => {
    log('device: force-stop app');
    forceStop(adb);
    const listing = listDb(adb);

    log('device: pull db');
    const local = pullDb(adb, dir, listing);
    assertSignedInAs(local, uid, label);
    const removed = removeKeysFromDb(local, keys);

    log(`device: push db back (${removed} keys removed)`);
    try {
      for (const s of SIDECARS) {
        if (listing.includes(`RKStorage${s}`)) adb(['shell', 'run-as', PKG, 'rm', '-f', `${DB}${s}`]);
      }
      adb(['push', local, DEVICE_TMP]);
      adb(['shell', 'run-as', PKG, 'cp', DEVICE_TMP, STAGED]);
      forceStop(adb);
      adb(['shell', 'run-as', PKG, 'mv', STAGED, DB]);
    } finally {
      adb(['shell', 'rm', '-f', DEVICE_TMP]);
    }

    log('device: verify');
    const vdir = mkdtempSync(join(dir, 'verify-'));
    const left = countKeys(pullDb(adb, vdir, listDb(adb)), keys);
    forceStop(adb);
    if (left > 0) throw new Error(`${left} account keys still on the device after the push back`);
    return { removed };
  });
}
