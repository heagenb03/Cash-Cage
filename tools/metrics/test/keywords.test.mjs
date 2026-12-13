import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { itunesRank, appendHistory, rankAll, parseTerms, keywordMetrics } from '../lib/keywords.mjs';

const OPTS = { appId: '6759301097', country: 'us' };
const stub = (results) => async () => ({ ok: true, status: 200, json: async () => ({ results }) });

test('rank is 1-based index and topApp is first result name', async () => {
  const results = [1, 2, 3, 4].map((i) => ({ trackId: i, trackName: `App ${i}` }));
  results.push({ trackId: 6759301097, trackName: 'Cash Cage' });
  const r = await itunesRank('poker', { ...OPTS, fetchImpl: stub(results) });
  assert.equal(r.rank, 5);
  assert.equal(r.topApp, 'App 1');
});

test('absent app gives null rank', async () => {
  const r = await itunesRank('x', { ...OPTS, fetchImpl: stub([{ trackId: 1, trackName: 'A' }]) });
  assert.equal(r.rank, null);
  assert.equal(r.topApp, 'A');
});

test('request url encodes the term', async () => {
  let url;
  const fetchImpl = async (u) => { url = u; return { ok: true, status: 200, json: async () => ({ results: [] }) }; };
  await itunesRank('poker buy in', { ...OPTS, fetchImpl });
  assert.match(url, /term=poker%20buy%20in&entity=software&country=us&limit=200/);
});

test('rejecting fetch and non-2xx give error', async () => {
  const r = await itunesRank('x', { ...OPTS, fetchImpl: async () => { throw new Error('boom'); } });
  assert.equal(r.rank, null);
  assert.match(r.error, /boom/);
  const r2 = await itunesRank('x', { ...OPTS, fetchImpl: async () => ({ ok: false, status: 503 }) });
  assert.equal(r2.rank, null);
  assert.ok(r2.error);
});

test('rankAll keeps other terms when one fails', async () => {
  const fetchImpl = async (u) => {
    if (u.includes('bad')) throw new Error('nope');
    return { ok: true, status: 200, json: async () => ({ results: [{ trackId: 6759301097, trackName: 'Me' }] }) };
  };
  const out = await rankAll(['a', 'bad', 'c'], { ...OPTS, fetchImpl, gapMs: 0 });
  assert.deepEqual(out.map((o) => o.rank), [1, null, 1]);
  assert.ok(out[1].error);
});

test('appendHistory writes header once, empty cell for null, quotes topApp', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kw-'));
  const p = path.join(dir, 'sub', 'history.csv');
  appendHistory(p, '2026-12-13', [{ term: 'a', popularity: 30, rank: null, topApp: 'X, Y' }]);
  appendHistory(p, '2026-12-14', [{ term: 'a', popularity: null, rank: 7, topApp: null }]);
  const lines = fs.readFileSync(p, 'utf8').trim().split(/\r?\n/);
  assert.deepEqual(lines, [
    'date,term,popularity,rank,top_app',
    '2026-12-13,a,30,,"X, Y"',
    '2026-12-14,a,,7,',
  ]);
});

test('parseTerms trims, skips blanks and comments, dedupes', () => {
  assert.deepEqual(parseTerms('# c\n  poker \n\npoker\r\nbuyin\n'), ['poker', 'buyin']);
});

test('keywordMetrics shapes metrics', () => {
  const m = keywordMetrics(
    [{ term: 'a', rank: 3, topApp: 'T' }, { term: 'b', rank: null, topApp: null, error: 'e' }],
    { a: 40 },
    '2026-12-13',
  );
  assert.deepEqual(m[0], {
    id: 'keyword.rank:a', value: 3, window: { from: null, to: '2026-12-13' },
    def: 1, source: 'keywords', breakdown: { popularity: 40 },
  });
  assert.equal(m[1].value, null);
  assert.equal('breakdown' in m[1], false);
});
