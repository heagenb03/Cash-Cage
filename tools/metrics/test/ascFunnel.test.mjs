import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAscCsv, ascFunnel } from '../lib/ascFunnel.mjs';
import fs from 'node:fs';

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

test('window after the data gives zeros and null ratios', () => {
  const m = byId(ascFunnel(files, { from: '2027-01-01', to: '2027-01-31' }));
  assert.equal(m['store.impressions'].value, 0);
  assert.equal(m['store.downloads'].value, 0);
  assert.equal(m['store.viewsPerImpression'].value, null);
  assert.equal(m['store.downloadsPerView'].value, null);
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
