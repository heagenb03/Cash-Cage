import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  removeKeysFromDb,
  wipeDevice,
  preflightDevice,
  signedInUid,
  PKG,
} from '../lib/deviceStorage.mjs';
import { localWipeKeys } from '../lib/localKeys.mjs';

const AUTH_KEY = 'firebase:authUser:x:[DEFAULT]';
const KEEP = ['review_install_date', 'cc.intro_seen', 'cc.currency:other-uid', AUTH_KEY];

function makeDb(dir, keys, values = {}) {
  const path = join(dir, 'RKStorage');
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE catalystLocalStorage (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const ins = db.prepare('INSERT INTO catalystLocalStorage (key, value) VALUES (?, ?)');
  for (const k of keys) ins.run(k, values[k] ?? 'v');
  db.close();
  return path;
}

const keysIn = (path) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const rows = db.prepare('SELECT key FROM catalystLocalStorage ORDER BY key').all().map((r) => r.key);
  db.close();
  return rows;
};

const tmp = (p) => mkdtempSync(join(tmpdir(), p));

test('removeKeysFromDb deletes the 14 keys and keeps the rest', () => {
  const path = makeDb(tmp('qa-rm-'), [...localWipeKeys('u1'), ...KEEP]);
  assert.equal(removeKeysFromDb(path, localWipeKeys('u1')), 14);
  assert.deepEqual(keysIn(path), [...KEEP].sort());
});

test('removeKeysFromDb is idempotent', () => {
  const path = makeDb(tmp('qa-rm-'), [...localWipeKeys('u1'), ...KEEP]);
  removeKeysFromDb(path, localWipeKeys('u1'));
  assert.equal(removeKeysFromDb(path, localWipeKeys('u1')), 0);
  assert.deepEqual(keysIn(path), [...KEEP].sort());
});

test('signedInUid reads the Firebase Auth row, or null when signed out', () => {
  assert.equal(signedInUid(makeDb(tmp('qa-uid-'), [AUTH_KEY, 'x'], { [AUTH_KEY]: '{"uid":"u9"}' })), 'u9');
  assert.equal(signedInUid(makeDb(tmp('qa-uid-'), ['x'])), null);
});

/** A fake adb over an in-memory "device" holding one RKStorage file. */
function fakeAdb({ appRunning = true, failPushBack = false, signedIn = 'u1', failCp = false } = {}) {
  const values = signedIn ? { [AUTH_KEY]: JSON.stringify({ uid: signedIn, email: 'e' }) } : {};
  const keys = [...localWipeKeys('u1'), ...KEEP].filter((k) => signedIn || k !== AUTH_KEY);
  const device = { db: readFileSync(makeDb(tmp('qa-src-'), keys, values)), tmp: null, staged: null };
  const calls = [];
  const state = { appRunning, dbReadWhileRunning: false };
  const adb = (args) => {
    const a = args.join(' ');
    calls.push(a);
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
    if (a === `shell run-as ${PKG} cp /data/local/tmp/RKStorage databases/RKStorage.qa-tmp`) {
      if (failCp) throw new Error('cp: No space left on device');
      device.staged = device.tmp;
      return Buffer.from('');
    }
    if (a === `shell run-as ${PKG} mv databases/RKStorage.qa-tmp databases/RKStorage`) {
      if (!failPushBack) device.db = device.staged;
      return Buffer.from('');
    }
    if (a.startsWith('shell rm') || a.startsWith(`shell run-as ${PKG} rm`)) return Buffer.from('');
    throw new Error(`unexpected adb call: ${a}`);
  };
  return { adb, calls, state, device };
}

test('wipeDevice force-stops the app before reading the db, then removes the keys on the device', async () => {
  const dir = tmp('qa-dev-');
  const fake = fakeAdb();
  const res = await wipeDevice('u1', { adb: fake.adb, workDir: dir });
  assert.equal(fake.calls[0], `shell am force-stop ${PKG}`);
  assert.equal(fake.state.dbReadWhileRunning, false);
  assert.equal(res.removed, 14);
  const out = join(dir, 'device-after');
  writeFileSync(out, fake.device.db);
  assert.deepEqual(keysIn(out), [...KEEP].sort());
});

test('wipeDevice fails loudly when the keys are still on the device afterwards', async () => {
  const fake = fakeAdb({ failPushBack: true });
  await assert.rejects(wipeDevice('u1', { adb: fake.adb, workDir: tmp('qa-dev-') }), /still on the device/);
});

test('wipeDevice surfaces an adb failure', async () => {
  const adb = () => {
    throw new Error('adb: no devices/emulators found');
  };
  await assert.rejects(wipeDevice('u1', { adb, workDir: tmp('qa-dev-') }), /no devices/);
});

test('wipeDevice refuses when another account is signed in on the device, and changes nothing', async () => {
  const fake = fakeAdb({ signedIn: 'someone-else' });
  const before = fake.device.db;
  await assert.rejects(wipeDevice('u1', { adb: fake.adb, workDir: tmp('qa-dev-') }), /signed in as someone-else/);
  assert.equal(fake.device.db, before);
  assert.ok(!fake.calls.some((c) => c.startsWith('push')));
});

test('preflightDevice force-stops, checks the signed-in uid, and refuses a mismatch or no sign-in', async () => {
  const ok = fakeAdb();
  await preflightDevice('u1', { adb: ok.adb, workDir: tmp('qa-pre-') });
  assert.equal(ok.calls[0], `shell am force-stop ${PKG}`);
  const other = fakeAdb({ signedIn: 'other' });
  await assert.rejects(preflightDevice('u1', { adb: other.adb, workDir: tmp('qa-pre-') }), /signed in as other/);
  const none = fakeAdb({ signedIn: null });
  await assert.rejects(preflightDevice('u1', { adb: none.adb, workDir: tmp('qa-pre-') }), /no account signed in/);
});

test('push-back removes sidecars first, stages a copy, force-stops, then renames it into place', async () => {
  const fake = fakeAdb();
  await wipeDevice('u1', { adb: fake.adb, workDir: tmp('qa-dev-') });
  const at = (c) => fake.calls.indexOf(c);
  const rmJournal = at(`shell run-as ${PKG} rm -f databases/RKStorage-journal`);
  const push = fake.calls.findIndex((c) => c.startsWith('push'));
  const mv = at(`shell run-as ${PKG} mv databases/RKStorage.qa-tmp databases/RKStorage`);
  assert.ok(rmJournal >= 0 && rmJournal < push, 'sidecar removed before the push');
  assert.ok(mv > push, 'renamed into place after the push');
  assert.equal(fake.calls[mv - 1], `shell am force-stop ${PKG}`, 'force-stop right before the rename');
  assert.equal(at(`shell run-as ${PKG} cp /data/local/tmp/RKStorage databases/RKStorage`), -1, 'no in-place copy');
});

test('the device tmp copy is removed even when the copy fails', async () => {
  const fake = fakeAdb({ failCp: true });
  await assert.rejects(wipeDevice('u1', { adb: fake.adb, workDir: tmp('qa-dev-') }), /No space left/);
  assert.ok(fake.calls.includes('shell rm -f /data/local/tmp/RKStorage'));
});

test('host temp copies of the db are deleted after a wipe and after a preflight', async () => {
  const dir = tmp('qa-dev-');
  await wipeDevice('u1', { adb: fakeAdb().adb, workDir: dir });
  await preflightDevice('u1', { adb: fakeAdb().adb, workDir: dir });
  assert.deepEqual(readdirSync(dir), []);
});

test('a signed-in mismatch names the expected account label', async () => {
  const other = fakeAdb({ signedIn: 'other' });
  await assert.rejects(
    preflightDevice('u1', { adb: other.adb, workDir: tmp('qa-pre-'), label: 'signup1 (cashcageapp+signup1@gmail.com)' }),
    /signed in as other, not signup1 \(cashcageapp\+signup1@gmail\.com\)/,
  );
  const other2 = fakeAdb({ signedIn: 'other' });
  await assert.rejects(
    wipeDevice('u1', { adb: other2.adb, workDir: tmp('qa-dev-'), label: 'main (cashcageapp@gmail.com)' }),
    /not main \(cashcageapp@gmail\.com\)/,
  );
});
