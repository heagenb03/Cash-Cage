import test from 'node:test';
import assert from 'node:assert/strict';
import { getApps } from 'firebase-admin/app';
import { getReadOnlyDb } from '../lib/admin.mjs';

test('GAC set throws guidance before initializing an app', () => {
  const prev = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  process.env.GOOGLE_APPLICATION_CREDENTIALS = 'x.json';
  try {
    assert.throws(() => getReadOnlyDb(), /env -u GOOGLE_APPLICATION_CREDENTIALS/);
    assert.equal(getApps().length, 0);
  } finally {
    if (prev === undefined) delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    else process.env.GOOGLE_APPLICATION_CREDENTIALS = prev;
  }
});
