import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAdmin } from '../lib/admin.mjs';

test('GAC hint names --account', () => {
  const prev = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  process.env.GOOGLE_APPLICATION_CREDENTIALS = 'x';
  try {
    assert.throws(() => getAdmin(), /--account <main\|signup1\|sandbox>/);
  } finally {
    if (prev === undefined) delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    else process.env.GOOGLE_APPLICATION_CREDENTIALS = prev;
  }
});
