import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkArgs } from '../lib/args.mjs';
import { UsageError } from '../lib/lock.mjs';

for (const [cmd, args] of [
  ['status', []],
  ['wipe', []],
  ['seed', ['one-game']],
  ['tier', ['pro']],
  ['tier', ['trial', '5']],
]) {
  test(`accepts ${cmd} ${args.join(' ')}`.trim(), () => {
    assert.doesNotThrow(() => checkArgs(cmd, args));
  });
}

for (const args of [['pro', '5', 'x'], []]) {
  test(`rejects tier with ${args.length} args, naming tier's usage`, () => {
    assert.throws(() => checkArgs('tier', args), (e) => e instanceof UsageError && /tier/.test(e.message));
  });
}

for (const [cmd, args] of [
  ['wipe', ['now']],
  ['status', ['x']],
  ['seed', []],
  ['seed', ['a', 'b']],
]) {
  test(`rejects ${cmd} with ${args.length} args`, () => {
    assert.throws(() => checkArgs(cmd, args), UsageError);
  });
}

for (const cmd of ['nope', undefined]) {
  test(`unknown command ${cmd} gets the command list`, () => {
    assert.throws(
      () => checkArgs(cmd, []),
      (e) => e instanceof UsageError && /usage: qa\.mjs <wipe\|seed\|status\|tier>/.test(e.message),
    );
  });
}

for (const state of ['free', 'pro', 'lapsed', 'trial-expired']) {
  test(`rejects tier ${state} with a days argument (only trial takes days)`, () => {
    assert.throws(
      () => checkArgs('tier', [state, '5']),
      (e) => e instanceof UsageError && /only tier trial takes days/.test(e.message),
    );
  });
}
