import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { itunesRank, appendHistory, rankAll, parseTerms, keywordMetrics, historyRows, failedCount } from '../lib/keywords.mjs';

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
  assert.equal(m.length, 1);
});

test('403/429 are retried with backoff then succeed', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls < 3) return { ok: false, status: calls === 1 ? 403 : 429 };
    return { ok: true, status: 200, json: async () => ({ results: [{ trackId: 6759301097, trackName: 'Me' }] }) };
  };
  const sleeps = [];
  const r = await itunesRank('x', { ...OPTS, fetchImpl, backoffMs: [10, 30], sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(r.rank, 1);
  assert.equal(r.error, undefined);
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [10, 30]);
});

test('persistent 429 gives an error after 3 attempts', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { ok: false, status: 429 }; };
  const r = await itunesRank('x', { ...OPTS, fetchImpl, backoffMs: [0, 0], sleep: async () => {} });
  assert.equal(calls, 3);
  assert.match(r.error, /429/);
});

test('other HTTP errors are not retried', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { ok: false, status: 503 }; };
  const r = await itunesRank('x', { ...OPTS, fetchImpl, backoffMs: [0, 0], sleep: async () => {} });
  assert.equal(calls, 1);
  assert.ok(r.error);
});

test('keywordMetrics leaves failed terms out', () => {
  const m = keywordMetrics(
    [{ term: 'a', rank: 3, topApp: 'T' }, { term: 'b', rank: null, topApp: null, error: 'e' }],
    {},
    '2026-12-13',
  );
  assert.deepEqual(m.map((x) => x.id), ['keyword.rank:a']);
});

test('historyRows writes ERR for failed terms and counts them', () => {
  const rows = historyRows(
    [{ term: 'a', rank: null, topApp: 'T' }, { term: 'b', rank: null, topApp: null, error: 'e' }],
    { a: 30, b: 10 },
  );
  assert.deepEqual(rows, [
    { term: 'a', popularity: 30, rank: null, topApp: 'T' },
    { term: 'b', popularity: 10, rank: 'ERR', topApp: null },
  ]);
  assert.equal(failedCount([{ error: 'e' }, {}]), 1);
});

test('keywords parseArgs takes --gap-ms', async () => {
  const { parseArgs } = await import('../keywords.mjs');
  assert.equal(parseArgs(['--list', 'l', '--date', '2026-12-13']).gapMs, 3500);
  assert.equal(parseArgs(['--list', 'l', '--date', '2026-12-13', '--gap-ms', '0']).gapMs, 0);
  assert.throws(() => parseArgs(['--list', 'l', '--date', '2026-12-13', '--gap-ms', 'x']));
});
