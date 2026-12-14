import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadExclusions,
  isExcluded,
  buildCandidates,
  ExclusionsMissingError,
} from '../lib/exclusions.mjs';

const tmp = (content) => {
  const p = join(mkdtempSync(join(tmpdir(), 'excl-')), 'e.json');
  writeFileSync(p, content);
  return p;
};

test('missing file throws ExclusionsMissingError', () => {
  assert.throws(() => loadExclusions(join(tmpdir(), 'nope-xyz', 'e.json')), ExclusionsMissingError);
});

test('empty lists throw', () => {
  assert.throws(
    () => loadExclusions(tmp('{"version":1,"emails":[],"patterns":[]}')),
    ExclusionsMissingError,
  );
});

test('invalid JSON throws unreadable', () => {
  assert.throws(() => loadExclusions(tmp('{oops')), /unreadable/);
});

test('valid file loads', () => {
  const ex = loadExclusions(tmp('{"version":2,"emails":[" A@B.com "],"patterns":["tmp"]}'));
  assert.equal(ex.version, 2);
  assert.ok(ex.emails.has('a@b.com'));
  assert.equal(ex.patterns.length, 1);
});

test('isExcluded', () => {
  const ex = { emails: new Set(['qa@x.com']), patterns: [/@example\.com$/i] };
  assert.equal(isExcluded({ email: ' QA@X.com ' }, ex), true);
  assert.equal(isExcluded({ email: 'z@example.com' }, ex), true);
  assert.equal(isExcluded({ email: '' }, ex), false);
  assert.equal(isExcluded({}, ex), false);
  assert.equal(isExcluded({ email: 'real@gmail.com' }, ex), false);
});

test('buildCandidates', () => {
  const r = buildCandidates(
    [
      { uid: '1', email: 'a@x.com', createdAt: 1 },
      { uid: '2', email: '', createdAt: 1 },
      { uid: '3', email: 'Real@gmail.com', createdAt: 1 },
      { uid: '4', email: 'CashCageApp@gmail.com', createdAt: 1 },
    ],
    { qaEmails: ['cashcageapp@gmail.com'] },
  );
  assert.deepEqual(r.emails, ['a@x.com', 'cashcageapp@gmail.com']);
  assert.equal(r._reasons['cashcageapp@gmail.com'], 'qa account');
  assert.equal(r._reasons['a@x.com'], 'test pattern');
  assert.equal(r.version, 1);
  assert.deepEqual(r.patterns, ['@example\\.com$', 'tmpmail', '^a@x\\.com$']);
});

test('qa email matching a pattern is reported as qa account', () => {
  const r = buildCandidates([{ uid: '1', email: 'q@example.com' }], { qaEmails: ['q@example.com'] });
  assert.deepEqual(r.emails, ['q@example.com']);
  assert.equal(r._reasons['q@example.com'], 'qa account');
});

test('non-array emails/patterns and non-finite version throw', () => {
  for (const c of [
    '{"emails":"a@b.com","patterns":[]}',
    '{"emails":["a@b.com"],"patterns":"x"}',
    '{"version":"abc","emails":["a@b.com"]}',
  ]) assert.throws(() => loadExclusions(tmp(c)), (e) => e instanceof ExclusionsMissingError && /unreadable/.test(e.message), c);
});
