import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localWipeKeys } from './localKeys.mjs';

export const PKG = 'com.heagenb03.CashCage';
const DB = 'databases/RKStorage';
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

/**
 * Delete the given keys from an AsyncStorage SQLite file. Checkpoints a WAL first if one sits
 * beside it, so no edit hides in an un-merged log. Returns the number of rows deleted.
 */
export function removeKeysFromDb(dbPath, keys) {
  const db = new DatabaseSync(dbPath);
  try {
    const ok = db.prepare('PRAGMA integrity_check').get();
    if (Object.values(ok)[0] !== 'ok') throw new Error(`integrity_check failed: ${JSON.stringify(ok)}`);
    if (existsSync(`${dbPath}-wal`)) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const del = db.prepare('DELETE FROM catalystLocalStorage WHERE key = ?');
    let removed = 0;
    db.exec('BEGIN');
    for (const k of keys) removed += Number(del.run(k).changes);
    db.exec('COMMIT');
    if (existsSync(`${dbPath}-wal`)) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return removed;
  } finally {
    db.close();
  }
}

function countKeys(dbPath, keys) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const q = db.prepare('SELECT COUNT(*) AS n FROM catalystLocalStorage WHERE key = ?');
    return keys.reduce((n, k) => n + Number(q.get(k).n), 0);
  } finally {
    db.close();
  }
}

/** Pull the db (and any sidecar that has content) into dir; returns the local db path. */
function pullDb(adb, dir, listing) {
  const local = join(dir, 'RKStorage');
  writeFileSync(local, adb(['exec-out', 'run-as', PKG, 'cat', DB]));
  for (const s of SIDECARS) {
    if (!listing.includes(`RKStorage${s}`)) continue;
    const buf = adb(['exec-out', 'run-as', PKG, 'cat', `${DB}${s}`]);
    if (buf.length > 0) writeFileSync(`${local}${s}`, buf);
  }
  return local;
}

/**
 * Clear this account's keys from the emulator's AsyncStorage. Force-stops the app first so no
 * open handle writes over the edit, and verifies by pulling again afterwards.
 */
export async function wipeDevice(uid, { adb = realAdb, workDir, log = () => {} } = {}) {
  const keys = localWipeKeys(uid);
  const dir = mkdtempSync(join(workDir ?? tmpdir(), 'qa-wipe-'));

  log('device: force-stop app');
  adb(['shell', 'am', 'force-stop', PKG]);

  const listing = adb(['shell', 'run-as', PKG, 'ls', 'databases/'])
    .toString()
    .split(/\s+/)
    .filter(Boolean);
  if (!listing.includes('RKStorage')) {
    throw new Error(`no ${DB} on the device (found: ${listing.join(', ') || 'nothing'})`);
  }

  log('device: pull db');
  const local = pullDb(adb, dir, listing);
  const removed = removeKeysFromDb(local, keys);

  log(`device: push db back (${removed} keys removed)`);
  adb(['push', local, DEVICE_TMP]);
  adb(['shell', 'run-as', PKG, 'cp', DEVICE_TMP, DB]);
  for (const s of SIDECARS) {
    if (listing.includes(`RKStorage${s}`)) adb(['shell', 'run-as', PKG, 'rm', '-f', `${DB}${s}`]);
  }
  adb(['shell', 'rm', '-f', DEVICE_TMP]);

  log('device: verify');
  const vdir = mkdtempSync(join(dir, 'verify-'));
  const vlisting = adb(['shell', 'run-as', PKG, 'ls', 'databases/']).toString().split(/\s+/).filter(Boolean);
  const left = countKeys(pullDb(adb, vdir, vlisting), keys);
  if (left > 0) throw new Error(`${left} account keys still on the device after the push back`);
  return { removed };
}
