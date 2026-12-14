import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAscCsv, ascFunnel } from '../lib/ascFunnel.mjs';
import fs from 'node:fs';
import os from 'node:os';

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'asc-2026-12-07');
const files = {
  impressions: path.join(FX, 'impressions-by-source-lifetime.csv'),
  pageViews: path.join(FX, 'page-views-by-source-lifetime.csv'),
  downloads: path.join(FX, 'first-time-downloads-by-source-lifetime.csv'),
};
const byId = (ms) => Object.fromEntries(ms.map((m) => [m.id, m]));

test('parseAscCsv skips preamble, converts M/D/YY dates, keys by source', () => {
  const { dates, bySource } = parseAscCsv(fs.readFileSync(files.impressions, 'utf8'));
  assert.equal(dates[0], '2026-04-12');
  assert.equal(dates.at(-1), '2026-12-06');
  assert.equal(bySource['App Store Search'].length, dates.length);
  assert.ok('App Referrer' in bySource);
});

test('lifetime App Store Search matches the README', () => {
  const m = byId(ascFunnel(files, { from: '2026-04-12', to: '2026-12-06' }));
  assert.equal(m['store.impressions'].value, 13704);
  assert.equal(m['store.pageViews'].value, 266);
  assert.equal(m['store.downloads'].value, 72);
  assert.equal(m['store.viewsPerImpression'].value, 0.0194);
  assert.equal(m['store.downloadsPerImpression'].value, 0.0053);
  assert.equal(m['store.downloadsPerView'].value, 0.2707);
  assert.equal(m['store.impressions'].breakdown['App Store Search'], 13704);
  assert.equal(m['store.impressions'].def, 1);
  assert.equal(m['store.impressions'].source, 'asc');
  assert.equal(m['store.viewsPerImpression'].breakdown, undefined);
});

test('last 30 days matches the README (inclusive window)', () => {
  const m = byId(ascFunnel(files, { from: '2026-11-07', to: '2026-12-06' }));
  assert.equal(m['store.impressions'].value, 3085);
  assert.equal(m['store.pageViews'].value, 38);
  assert.equal(m['store.downloads'].value, 14);
  assert.deepEqual(m['store.impressions'].window, { from: '2026-11-07', to: '2026-12-06' });
});

test('window after the data throws', () => {
  assert.throws(() => ascFunnel(files, { from: '2027-01-01', to: '2027-01-31' }), /outside/);
});

test('absent source column counts as 0', () => {
  const m = byId(ascFunnel(files, { from: '2026-11-07', to: '2026-12-06' }, 'Nope'));
  assert.equal(m['store.impressions'].value, 0);
  assert.equal(m['store.viewsPerImpression'].value, null);
});

test('missing file throws naming the path', () => {
  const bad = path.join(FX, 'does-not-exist.csv');
  assert.throws(
    () => ascFunnel({ ...files, pageViews: bad }, { from: '2026-11-07', to: '2026-12-06' }),
    (e) => e instanceof Error && e.message.includes(bad),
  );
});

const tmpCsv = (rows) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'asc-'));
  const f = path.join(d, 'x.csv');
  fs.writeFileSync(f, `Name,x\n\nDate,App Store Search Impressions (Unique Devices)\n${rows}`);
  return f;
};
const three = (f) => ({ impressions: f, pageViews: f, downloads: f });

test('file with zero dated rows throws naming the file', () => {
  const f = tmpCsv('');
  assert.throws(() => ascFunnel(three(f), { from: '2026-01-01', to: '2026-01-02' }), (e) => e.message.includes(f) && /no dated rows/.test(e.message));
});

test('window outside the export dates throws naming file and range', () => {
  const f = tmpCsv('1/1/26,5\n1/2/26,6\n');
  assert.throws(() => ascFunnel(three(f), { from: '2026-01-01', to: '2026-01-05' }), (e) => e.message.includes(f) && e.message.includes('2026-01-02'));
  assert.throws(() => ascFunnel(three(f), { from: '2025-12-30', to: '2026-01-02' }), /2025-12-30|2026-01-01/);
});

test('thousands separators are stripped', () => {
  const f = tmpCsv('1/1/26,"1,234"\n1/2/26,6\n');
  const m = byId(ascFunnel(three(f), { from: '2026-01-01', to: '2026-01-02' }));
  assert.equal(m['store.impressions'].value, 1240);
});

test('asc parseArgs validates dates', async () => {
  const { parseArgs } = await import('../asc.mjs');
  assert.throws(() => parseArgs(['--dir', 'd', '--from', '2026-1-1', '--to', '2026-01-02']), /YYYY-MM-DD/);
  assert.throws(() => parseArgs(['--dir', 'd', '--from', '2026-02-01', '--to', '2026-01-02']), /before|from/);
  assert.equal(parseArgs(['--dir', 'd', '--from', '2026-01-01', '--to', '2026-01-02']).to, '2026-01-02');
});
