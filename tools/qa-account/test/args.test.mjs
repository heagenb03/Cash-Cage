import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkArgs, parseArgv } from '../lib/args.mjs';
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
      (e) => e instanceof UsageError && /usage: qa\.mjs <wipe\|seed\|status\|tier\|config>/.test(e.message),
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

test('parseArgv: --account after the command', () => {
  assert.deepEqual(parseArgv(['status', '--account', 'signup1']), { cmd: 'status', account: 'signup1', args: [], skipDevice: false });
});
test('parseArgv: --account between and after command args', () => {
  assert.deepEqual(parseArgv(['tier', '--account', 'main', 'trial', '5']), { cmd: 'tier', account: 'main', args: ['trial', '5'], skipDevice: false });
  assert.deepEqual(parseArgv(['seed', 'one-game', '--account', 'main']), { cmd: 'seed', account: 'main', args: ['one-game'], skipDevice: false });
});
const usage = (re) => (e) => e instanceof UsageError && re.test(e.message);
test('missing --account is a usage error naming the accounts', () => {
  assert.throws(() => parseArgv(['wipe']), usage(/--account <main\|signup1\|sandbox>/));
});
test('duplicate --account is a usage error', () => {
  assert.throws(() => parseArgv(['status', '--account', 'main', '--account', 'signup1']), UsageError);
});
test('--account with no value is a usage error', () => {
  assert.throws(() => parseArgv(['status', '--account']), UsageError);
});
for (const name of ['other', 'toString', '__proto__', 'MAIN']) {
  test(`rejects --account ${name}`, () => {
    assert.throws(() => parseArgv(['status', '--account', name]), usage(/main\|signup1\|sandbox/));
  });
}
test('--account takes exactly the next token (tier --account pro is an unknown account)', () => {
  assert.throws(() => parseArgv(['tier', '--account', 'pro']), usage(/main\|signup1\|sandbox/));
});
test('--account=signup1 is a usage error, not a positional arg', () => {
  assert.throws(() => parseArgv(['status', '--account=signup1']), UsageError);
});
test('parseArgv still applies checkArgs to the remaining args', () => {
  assert.throws(() => parseArgv(['tier', '--account', 'main', 'free', '5']), usage(/only tier trial takes days/));
});

for (const argv of [
  ['status', '-x', '--account', 'main'],
  ['seed', 'one-game', '-a', 'main'],
]) {
  test(`refuses single-dash option in ${argv.join(' ')}`, () => {
    assert.throws(() => parseArgv(argv), (e) => e instanceof UsageError && /unknown option "-/.test(e.message));
  });
}

test('a negative integer token is not an option at parse time', () => {
  assert.doesNotThrow(() => parseArgv(['tier', 'trial', '-1', '--account', 'main']));
});

test('parseArgv: wipe takes --skip-device (for a capture device that is not the emulator)', () => {
  assert.deepEqual(parseArgv(['wipe', '--account', 'main', '--skip-device']), {
    cmd: 'wipe', account: 'main', args: [], skipDevice: true,
  });
  assert.equal(parseArgv(['wipe', '--account', 'main']).skipDevice, false);
});

test('parseArgv: --skip-device is refused on every command but wipe', () => {
  for (const argv of [['status', '--skip-device'], ['seed', 'one-game', '--skip-device'], ['tier', 'pro', '--skip-device']]) {
    assert.throws(() => parseArgv([...argv, '--account', 'main']), UsageError, argv.join(' '));
  }
});
