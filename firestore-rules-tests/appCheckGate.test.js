const test = require('node:test');
const assert = require('node:assert/strict');
const {
  APPCHECK_REFUSED_MESSAGE,
  appCheckGate,
  clientVersionFields,
} = require('../functions/lib/appCheckGate.js');

function run(over) {
  const calls = [];
  const ctx = {
    fn: 'submitReport',
    app: undefined,
    data: undefined,
    enforce: false,
    log: (msg, fields) => calls.push([msg, fields]),
    ...over,
  };
  let err;
  try {
    appCheckGate(ctx);
  } catch (e) {
    err = e;
  }
  return { calls, err };
}

test('monitor mode, no app: logs NOT_VALID and does not throw', () => {
  const { calls, err } = run({});
  assert.equal(err, undefined);
  assert.deepEqual(calls, [
    ['appcheck', { fn: 'submitReport', app: 'NOT_VALID', appVersion: null, platform: null, enforce: false }],
  ]);
});

test('enforce mode, no app: throws failed-precondition with the exact message', () => {
  const { calls, err } = run({ enforce: true, fn: 'deleteUserData' });
  assert.equal(err.code, 'failed-precondition');
  assert.equal(err.message, APPCHECK_REFUSED_MESSAGE);
  assert.equal(
    APPCHECK_REFUSED_MESSAGE,
    "This version of Cash Cage can't be verified. Update Cash Cage from the App Store and try again."
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].enforce, true);
});

test('enforce mode, app present: logs VALID and does not throw', () => {
  const { calls, err } = run({ enforce: true, app: { appId: 'x' }, data: { appVersion: '2.1.1', platform: 'ios' } });
  assert.equal(err, undefined);
  assert.deepEqual(calls[0][1], {
    fn: 'submitReport', app: 'VALID', appVersion: '2.1.1', platform: 'ios', enforce: true,
  });
});

test('clientVersionFields reads the report payload shape', () => {
  assert.deepEqual(clientVersionFields({ device: { appVersion: '2.1.1', platform: 'android' } }), {
    appVersion: '2.1.1', platform: 'android',
  });
});

test('clientVersionFields reads the delete shape', () => {
  assert.deepEqual(clientVersionFields({ appVersion: '2.1.1', platform: 'ios' }), {
    appVersion: '2.1.1', platform: 'ios',
  });
});

test('clientVersionFields nulls strings over 32 chars', () => {
  const long = 'x'.repeat(200);
  assert.deepEqual(clientVersionFields({ appVersion: long, platform: long }), {
    appVersion: null, platform: null,
  });
});

test('clientVersionFields tolerates undefined and non-object data', () => {
  const nulls = { appVersion: null, platform: null };
  assert.deepEqual(clientVersionFields(undefined), nulls);
  assert.deepEqual(clientVersionFields(null), nulls);
  assert.deepEqual(clientVersionFields('str'), nulls);
});
