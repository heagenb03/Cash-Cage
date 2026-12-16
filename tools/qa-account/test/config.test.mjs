import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfigArg } from '../lib/config.mjs';
import { parseArgv } from '../lib/args.mjs';
import { UsageError } from '../lib/lock.mjs';

test('config show', () => {
  assert.deepEqual(parseConfigArg('show'), { action: 'show' });
});

test('config delete', () => {
  assert.deepEqual(parseConfigArg('delete'), { action: 'delete' });
});

for (const v of ['2.1.0', '2.1.1', '9.9.9', '10.0.12']) {
  test(`config sets ${v}`, () => {
    assert.deepEqual(parseConfigArg(v), { action: 'set', minVersion: v });
  });
}

for (const bad of ['2.1', 'v2.1.1', '2.1.1-beta', '', ' 2.1.1', 'DELETE', '01.2.3x']) {
  test(`config refuses "${bad}"`, () => {
    assert.throws(() => parseConfigArg(bad), (e) => e instanceof UsageError);
  });
}

test('config needs no --account', () => {
  assert.deepEqual(parseArgv(['config', 'show']), {
    cmd: 'config',
    account: undefined,
    args: ['show'],
    skipDevice: false,
  });
});

test('config refuses --account (the doc is project-wide)', () => {
  assert.throws(() => parseArgv(['config', 'show', '--account', 'main']), (e) => e instanceof UsageError);
});

test('config takes exactly one argument', () => {
  assert.throws(() => parseArgv(['config']), (e) => e instanceof UsageError);
  assert.throws(() => parseArgv(['config', 'show', 'x']), (e) => e instanceof UsageError);
});

test('other commands still require --account', () => {
  assert.throws(() => parseArgv(['status']), (e) => e instanceof UsageError && /--account/.test(e.message));
});
