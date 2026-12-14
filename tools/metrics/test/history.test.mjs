import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { compareAll, previousFor, saveMetrics } from '../lib/history.mjs';

let dir;
const w = { from: null, to: '2026-12-01' };
const rec = (id, def, value) => ({ id, value, window: w, def, source: 't' });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-'));
  fs.writeFileSync(path.join(dir, '2026-12-01.json'), JSON.stringify({ savedAt: 'x', metrics: [rec('accounts.real', 1, 60)] }));
  fs.writeFileSync(path.join(dir, '2026-12-05-store.json'), JSON.stringify({ savedAt: 'x', metrics: [rec('store.views', 1, 9)] }));
  fs.writeFileSync(path.join(dir, '2026-12-03.json'), '{not json');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'hi');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('previousFor ok', () => {
  assert.deepEqual(previousFor(dir, { id: 'accounts.real', def: 1 }, '2026-12-13'), { status: 'ok', value: 60, file: '2026-12-01.json' });
});
test('previousFor definition-changed', () => {
  assert.equal(previousFor(dir, { id: 'accounts.real', def: 2 }, '2026-12-13').status, 'definition-changed');
});
test('previousFor none for unknown id or only-later files', () => {
  assert.deepEqual(previousFor(dir, { id: 'nope', def: 1 }, '2026-12-13'), { status: 'none' });
  assert.deepEqual(previousFor(dir, { id: 'accounts.real', def: 1 }, '2026-12-01'), { status: 'none' });
});
test('previousFor on missing dir is none', () => {
  assert.equal(previousFor(path.join(dir, 'zz'), { id: 'a', def: 1 }, 'z').status, 'none');
});
test('saveMetrics writes, creates dir, refuses overwrite', () => {
  const sub = path.join(dir, 'new', 'deep');
  const p = saveMetrics(sub, '2026-12-13', [rec('a', 1, 1)]);
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(j.metrics.length, 1);
  assert.ok(!Number.isNaN(Date.parse(j.savedAt)));
  assert.throws(() => saveMetrics(sub, '2026-12-13', []));
});
test('compareAll attaches previous', () => {
  const out = compareAll(dir, [rec('accounts.real', 1, 70)], '2026-12-13');
  assert.equal(out[0].previous.value, 60);
  assert.equal(out[0].value, 70);
});

test('mergeMetrics rejects duplicate ids', async () => {
  const { mergeMetrics } = await import('../report.mjs');
  assert.equal(mergeMetrics([[rec('a', 1, 1)], [rec('b', 1, 2)]]).length, 2);
  assert.throws(() => mergeMetrics([[rec('a', 1, 1)], [rec('a', 1, 2)]]), /a/);
});

test('previousFor returns window-changed when the span differs', () => {
  fs.writeFileSync(path.join(dir, '2026-12-02.json'), JSON.stringify({
    savedAt: 'x',
    metrics: [{ id: 'w', value: 5, window: { from: '2026-11-01', to: '2026-11-30' }, def: 1, source: 't' }],
  }));
  const same = { id: 'w', def: 1, window: { from: '2026-12-01', to: '2026-12-30' } };
  assert.equal(previousFor(dir, same, '2026-12-13').status, 'ok');
  const diff = { id: 'w', def: 1, window: { from: '2026-12-01', to: '2026-12-13' } };
  assert.deepEqual(previousFor(dir, diff, '2026-12-13'), { status: 'window-changed', value: 5, file: '2026-12-02.json' });
});

test('saveMetrics rejects bad names', () => {
  for (const bad of ['../x', 'x', '2026-12-13/../y', '2026-12-13-A', '2026-12-13.json']) {
    assert.throws(() => saveMetrics(dir, bad, []), /name/, bad);
  }
  saveMetrics(dir, '2026-12-14-store', []);
});
