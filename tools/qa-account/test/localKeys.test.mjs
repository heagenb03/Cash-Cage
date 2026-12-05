import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localWipeKeys } from '../lib/localKeys.mjs';

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'frontend');
const readTs = (rel) => readFileSync(join(FRONTEND, rel), 'utf8');

// Checked 2026-12-01 against frontend/services/accountKeys.ts (per-account bases) and
// storageService.ts (device-wide game keys). syncService has no keys of its own.
test('localWipeKeys lists the 16 account and game keys for the uid', () => {
  assert.deepEqual(localWipeKeys('u1'), [
    '@cashcage:games',
    '@cashcage:activeGameId',
    '@cashcage:pendingMutations',
    'saved_player_names:u1',
    'saved_player_names',
    'saved_player_tombstones:u1',
    'cc.currency:u1',
    'cc.defaultCashUnit:u1',
    'cc.defaultSettlementMode:u1',
    'cc.defaultTolerance:u1',
    'cc.defaultBuyIn:u1',
    'cc.tierCache:u1',
    '@cashcage:lastOfferedShare:u1',
    'cc.leftoverDismissed:u1',
    'cc.reminders:u1',
    'cc.accountSectionsExpanded:u1',
  ]);
});

test('localWipeKeys refuses an empty uid', () => {
  assert.throws(() => localWipeKeys(''));
});

// Resolves ACCOUNT_KEY_BASES from accountKeys.ts as text. Anything it cannot resolve to a
// string literal throws, so the parity test fails loudly instead of skipping a base.
function accountKeyBases() {
  const src = readTs('services/accountKeys.ts');
  const body = /ACCOUNT_KEY_BASES[^=]*=\s*\[([\s\S]*?)\n\];/.exec(src)?.[1];
  assert.ok(body, 'could not find the ACCOUNT_KEY_BASES array in accountKeys.ts');
  const code = body.replace(/\/\/.*$/gm, '');
  const imports = new Map(); // identifier -> module path under frontend/
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@\/([^']+)'/g)) {
    for (const name of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      imports.set(name, `${m[2]}.ts`);
    }
  }
  const bases = [];
  for (const raw of code.split(',').map((s) => s.trim()).filter(Boolean)) {
    const lit = /^'([^']*)'$/.exec(raw);
    if (lit) { bases.push(lit[1]); continue; }
    const spread = /^\.\.\.Object\.values\((\w+)\)$/.exec(raw);
    if (spread) {
      const mod = imports.get(spread[1]);
      assert.ok(mod, `no import for ${spread[1]}`);
      const obj = new RegExp(String.raw`export const ${spread[1]}\s*=\s*\{([\s\S]*?)\}`).exec(readTs(mod))?.[1];
      assert.ok(obj, `could not find the ${spread[1]} object literal in ${mod}`);
      const vals = [...obj.matchAll(/:\s*'([^']*)'/g)].map((m) => m[1]);
      assert.ok(vals.length > 0, `${spread[1]} has no string values`);
      bases.push(...vals);
      continue;
    }
    const mod = imports.get(raw);
    assert.ok(mod, `cannot resolve ${raw} in accountKeys.ts`);
    const def = new RegExp(String.raw`export const ${raw}\s*=\s*'([^']*)'`).exec(readTs(mod));
    assert.ok(def, `${raw} is not a string literal in ${mod}`);
    bases.push(def[1]);
  }
  return bases;
}

test('the resolver reads the 12 known ACCOUNT_KEY_BASES', () => {
  assert.deepEqual([...accountKeyBases()].sort(), [
    '@cashcage:lastOfferedShare',
    'cc.accountSectionsExpanded',
    'cc.currency',
    'cc.defaultBuyIn',
    'cc.defaultCashUnit',
    'cc.defaultSettlementMode',
    'cc.defaultTolerance',
    'cc.leftoverDismissed',
    'cc.reminders',
    'cc.tierCache',
    'saved_player_names',
    'saved_player_tombstones',
  ]);
});

// No allowed differences: the retired cc.accountSectionsExpanded is wiped too, so a stale
// value from an older install cannot survive a QA wipe.
test("per-uid wipe keys match the app's ACCOUNT_KEY_BASES exactly", () => {
  const suffix = ':U';
  const wiped = localWipeKeys('U').filter((k) => k.endsWith(suffix)).map((k) => k.slice(0, -suffix.length));
  assert.deepEqual([...wiped].sort(), [...accountKeyBases()].sort());
});
