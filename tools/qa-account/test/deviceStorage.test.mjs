import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { removeKeysFromDb, wipeDevice, PKG } from '../lib/deviceStorage.mjs';
import { localWipeKeys } from '../lib/localKeys.mjs';

const KEEP = [
  'review_install_date',
  'cc.intro_seen',
  'cc.currency:other-uid',
  'firebase:authUser:x:[DEFAULT]',
];

function makeDb(dir, keys) {
  const path = join(dir, 'RKStorage');
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE catalystLocalStorage (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const ins = db.prepare('INSERT INTO catalystLocalStorage (key, value) VALUES (?, ?)');
  for (const k of keys) ins.run(k, 'v');
  db.close();
  return path;
}

const keysIn = (path) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const rows = db.prepare('SELECT key FROM catalystLocalStorage ORDER BY key').all().map((r) => r.key);
  db.close();
  return rows;
};

test('removeKeysFromDb deletes the 10 keys and keeps the rest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-wipe-'));
  const path = makeDb(dir, [...localWipeKeys('u1'), ...KEEP]);
  assert.equal(removeKeysFromDb(path, localWipeKeys('u1')), 10);
  assert.deepEqual(keysIn(path), [...KEEP].sort());
});

test('removeKeysFromDb is idempotent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-wipe-'));
  const path = makeDb(dir, [...localWipeKeys('u1'), ...KEEP]);
  removeKeysFromDb(path, localWipeKeys('u1'));
  assert.equal(removeKeysFromDb(path, localWipeKeys('u1')), 0);
  assert.deepEqual(keysIn(path), [...KEEP].sort());
});

/** A fake adb over an in-memory "device" holding one RKStorage file. */
function fakeAdb(dir, { appRunning = true, failPushBack = false } = {}) {
  const device = { db: readFileSync(makeDb(dir, [...localWipeKeys('u1'), ...KEEP])), tmp: null };
  const calls = [];
  const state = { appRunning, dbReadWhileRunning: false };
  const adb = (args) => {
    calls.push(args.join(' '));
    const a = args.join(' ');
    if (a === `shell am force-stop ${PKG}`) {
      state.appRunning = false;
      return Buffer.from('');
    }
    if (a === `shell run-as ${PKG} ls databases/`) return Buffer.from('RKStorage\nRKStorage-journal\n');
    if (a === `exec-out run-as ${PKG} cat databases/RKStorage`) {
      if (state.appRunning) state.dbReadWhileRunning = true;
      return device.db;
    }
    if (a === `exec-out run-as ${PKG} cat databases/RKStorage-journal`) return Buffer.from('');
    if (args[0] === 'push') {
      device.tmp = readFileSync(args[1]);
      return Buffer.from('');
    }
    if (a === `shell run-as ${PKG} cp /data/local/tmp/RKStorage databases/RKStorage`) {
      if (!failPushBack) device.db = device.tmp;
      return Buffer.from('');
    }
    if (a.startsWith('shell rm') || a.startsWith(`shell run-as ${PKG} rm`)) return Buffer.from('');
    throw new Error(`unexpected adb call: ${a}`);
  };
  return { adb, calls, state, device };
}

test('wipeDevice force-stops the app before reading the db, then removes the keys on the device', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-dev-'));
  const fake = fakeAdb(dir);
  const res = await wipeDevice('u1', { adb: fake.adb, workDir: dir });
  assert.equal(fake.calls[0], `shell am force-stop ${PKG}`);
  assert.equal(fake.state.dbReadWhileRunning, false);
  assert.equal(res.removed, 10);
  const out = join(dir, 'device-after');
  writeFileSync(out, fake.device.db);
  assert.deepEqual(keysIn(out), [...KEEP].sort());
});

test('wipeDevice fails loudly when the keys are still on the device afterwards', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-dev-'));
  const fake = fakeAdb(dir, { failPushBack: true });
  await assert.rejects(wipeDevice('u1', { adb: fake.adb, workDir: dir }), /still on the device/);
});

test('wipeDevice surfaces an adb failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-dev-'));
  const adb = () => {
    throw new Error('adb: no devices/emulators found');
  };
  await assert.rejects(wipeDevice('u1', { adb, workDir: dir }), /no devices/);
});
