import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCompetitors,
  parseSubtitle,
  parseInAppPurchases,
  normalizeReviews,
  filterReviews,
  SPLITTER_TERMS,
  listingHash,
} from '../lib/competitors.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'competitors');
const fix = (n) => fs.readFileSync(path.join(FIX, n), 'utf8');

test('parseCompetitors reads id, group and name per line', () => {
  const out = parseCompetitors('# header\n\n6760981034\ttracker\tHG Poker\r\n458023433\tsplitter\tSplitwise\n');
  assert.deepEqual(out, [
    { id: '6760981034', group: 'tracker', name: 'HG Poker' },
    { id: '458023433', group: 'splitter', name: 'Splitwise' },
  ]);
});

test('parseCompetitors keeps a duplicate id once', () => {
  const out = parseCompetitors('1\ttracker\tA\n1\ttracker\tA again\n');
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'A');
});

test('parseCompetitors throws on a bad id or group', () => {
  assert.throws(() => parseCompetitors('x\ttracker\tName'), /bad line 1/);
  assert.throws(() => parseCompetitors('# c\n123\tfoo\tName'), /bad line 2/);
});

test('parseInAppPurchases reads names and prices in order, prices as exact strings', () => {
  assert.deepEqual(parseInAppPurchases(fix('page-iap.html')), [
    { name: 'Splitwise Pro', price: '$4.99' },
    { name: 'Splitwise Pro', price: '$39.99' },
    { name: 'Lifetime “Pro”', price: '$1,299.99' },
  ]);
});

test('parseInAppPurchases gives [] for a page without in-app purchases', () => {
  assert.deepEqual(parseInAppPurchases(fix('page-no-iap.html')), []);
});

test('parseInAppPurchases throws when the page has no annotations at all', () => {
  assert.throws(() => parseInAppPurchases(fix('page-broken.html')), /page shape changed/);
});

test('parseSubtitle takes the subtitle of the given bundle id, not the first on the page', () => {
  assert.equal(parseSubtitle(fix('page-iap.html'), 'com.Splitwise.SplitTheRest'), 'Split dinner bills with ease');
});

test('parseSubtitle gives null for a null subtitle and throws on a broken page', () => {
  assert.equal(parseSubtitle(fix('page-no-iap.html'), 'com.example.tracker'), null);
  assert.throws(() => parseSubtitle(fix('page-broken.html'), 'com.Splitwise.SplitTheRest'), /subtitle anchor not found/);
});

test('normalizeReviews keeps reviews, skips the app-info entry and drops authors', () => {
  const out = normalizeReviews(JSON.parse(fix('feed.json')));
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], {
    id: '11111111111',
    rating: 5,
    version: '26.12.0',
    date: '2026-12-11T11:41:27-07:00',
    title: 'Great for Poker night',
    text: 'We settle up every Friday after cards.',
  });
  const s = JSON.stringify(out);
  assert.ok(!s.includes('author'));
  assert.ok(!s.includes('Fixture Reviewer'));
});

test('normalizeReviews accepts a single entry object and a feed without entries', () => {
  const feed = JSON.parse(fix('feed.json'));
  assert.equal(normalizeReviews({ feed: { entry: feed.feed.entry[1] } }).length, 1);
  assert.deepEqual(normalizeReviews({ feed: {} }), []);
  assert.deepEqual(normalizeReviews({}), []);
});

test('filterReviews keeps poker reviews and drops rent ones', () => {
  const out = filterReviews(normalizeReviews(JSON.parse(fix('feed.json'))), SPLITTER_TERMS);
  assert.deepEqual(out.map((r) => r.title), ['Great for Poker night']);
});

test('SPLITTER_TERMS is the spec list', () => {
  assert.deepEqual(SPLITTER_TERMS, ['poker', 'cards', 'card game', 'game night', 'chips', 'buy-in', 'buy in', 'buyin']);
});

test('listingHash is 12 hex chars and changes with the text', () => {
  assert.match(listingHash('a', 'b'), /^[0-9a-f]{12}$/);
  assert.notEqual(listingHash('a', 'b'), listingHash('a', 'c'));
  assert.equal(listingHash(null, 'b'), listingHash('', 'b'));
});

// ---- Task 2: fetchers, metrics, CLI ----
import { lookupApp, fetchReviews, fetchPage, pullApp, competitorMetrics } from '../lib/competitors.mjs';
import { parseArgs } from '../competitors.mjs';

const noSleep = async () => {};
const res = (status, body, text) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => text ?? JSON.stringify(body),
});
const LOOKUP = {
  resultCount: 1,
  results: [{
    trackName: 'Splitwise', sellerName: 'Splitwise, Inc.', bundleId: 'com.Splitwise.SplitTheRest',
    description: 'Split bills.', averageUserRating: 4.7, userRatingCount: 30302, version: '26.12.0',
    currentVersionReleaseDate: '2026-12-10T00:00:00Z', releaseNotes: 'Fixes.', price: 0, formattedPrice: 'Free',
  }],
};
const entry = (n, title = `Poker night ${n}`) => ({
  author: { name: { label: `Person ${n}` } }, id: { label: String(n) }, 'im:rating': { label: '4' },
  'im:version': { label: '1' }, updated: { label: '2026-12-01' }, title: { label: title }, content: { label: 'x' },
});
const page = (from, n) => ({ feed: { entry: Array.from({ length: n }, (_, i) => entry(from + i)) } });
const OPTS = { sleep: noSleep, gapMs: 0, backoffMs: [1, 1] };

test('lookupApp reports an app missing from the US store', async () => {
  const r = await lookupApp('1', { ...OPTS, fetchImpl: async () => res(200, { resultCount: 0, results: [] }) });
  assert.deepEqual(r, { ok: false, error: 'not found in us store' });
});

test('lookupApp retries a 429 and maps the listing fields', async () => {
  let calls = 0;
  const fetchImpl = async (u) => {
    calls++;
    assert.match(u, /lookup\?id=458023433&country=us/);
    return calls === 1 ? res(429, {}) : res(200, LOOKUP);
  };
  const r = await lookupApp('458023433', { ...OPTS, fetchImpl });
  assert.equal(calls, 2);
  assert.equal(r.ok, true);
  assert.deepEqual(r.listing, {
    name: 'Splitwise', seller: 'Splitwise, Inc.', bundleId: 'com.Splitwise.SplitTheRest', description: 'Split bills.',
    rating: 4.7, ratingCount: 30302, version: '26.12.0', versionDate: '2026-12-10T00:00:00Z',
    releaseNotes: 'Fixes.', price: 'Free',
  });
});

test('fetchReviews pages until an empty page and dedupes by id', async () => {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    const p = Number(u.match(/page=(\d+)/)[1]);
    if (p === 1) return res(200, page(1, 50));
    if (p === 2) return res(200, page(50, 4)); // id 50 repeats
    return res(200, { feed: {} });
  };
  const r = await fetchReviews('9', { ...OPTS, fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.reviews.length, 53);
  assert.equal(urls.length, 3);
  assert.match(urls[0], /\/us\/rss\/customerreviews\/page=1\/id=9\/sortby=mostrecent\/json$/);
});

test('fetchReviews stops at a 400 after page 1 without error', async () => {
  const fetchImpl = async (u) => (u.includes('page=1/') ? res(200, page(1, 50)) : res(400, {}));
  const r = await fetchReviews('9', { ...OPTS, fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.reviews.length, 50);
});

test('fetchReviews fails when page 1 fails', async () => {
  const r = await fetchReviews('9', { ...OPTS, fetchImpl: async () => res(500, {}) });
  assert.equal(r.ok, false);
  assert.match(r.error, /HTTP 500/);
});

test('fetchReviews keeps earlier pages but reports an error when a later page fails', async () => {
  const fetchImpl = async (u) => (u.includes('page=1/') ? res(200, page(1, 50)) : res(500, {}));
  const r = await fetchReviews('9', { ...OPTS, fetchImpl });
  assert.equal(r.ok, false);
  assert.match(r.error, /page 2: HTTP 500/);
  assert.equal(r.reviews.length, 50);
});

test('fetchPage reads subtitle and in-app purchases with a browser user-agent', async () => {
  let headers;
  const fetchImpl = async (u, init) => {
    headers = init?.headers;
    assert.match(u, /apps\.apple\.com\/us\/app\/id458023433$/);
    return res(200, null, fix('page-iap.html'));
  };
  const r = await fetchPage('458023433', 'com.Splitwise.SplitTheRest', { ...OPTS, fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.subtitle, 'Split dinner bills with ease');
  assert.equal(r.iap.length, 3);
  assert.match(headers['user-agent'], /Mozilla/);
});

test('fetchPage reports a changed page shape as an error', async () => {
  const r = await fetchPage('1', 'b', { ...OPTS, fetchImpl: async () => res(200, null, fix('page-broken.html')) });
  assert.deepEqual(r, { ok: false, error: 'page shape changed' });
});

const router = ({ pageThrows = false } = {}) => async (u) => {
  if (u.includes('/lookup')) return res(200, LOOKUP);
  if (u.includes('customerreviews')) {
    if (!u.includes('page=1/')) return res(200, { feed: {} });
    return res(200, { feed: { entry: [entry(1), entry(2, 'Rent split')] } });
  }
  if (pageThrows) throw new Error('socket hang up');
  return res(200, null, fix('page-iap.html'));
};

test('pullApp filters splitter reviews and records the filter', async () => {
  const p = await pullApp({ id: '458023433', group: 'splitter', name: 'Splitwise' }, { ...OPTS, fetchImpl: router() });
  assert.deepEqual(p.reviews.map((r) => r.title), ['Poker night 1']);
  assert.deepEqual(p.reviewFilter, SPLITTER_TERMS);
  assert.deepEqual(p.errors, {});
  assert.equal(p.subtitle, 'Split dinner bills with ease');
});

test('pullApp keeps all tracker reviews', async () => {
  const p = await pullApp({ id: '1', group: 'tracker', name: 'T' }, { ...OPTS, fetchImpl: router() });
  assert.equal(p.reviews.length, 2);
  assert.equal(p.reviewFilter, null);
});

test('pullApp keeps listing and reviews when the page fetch throws', async () => {
  const p = await pullApp({ id: '1', group: 'tracker', name: 'T' }, { ...OPTS, fetchImpl: router({ pageThrows: true }) });
  assert.match(p.errors.page, /socket hang up/);
  assert.equal(p.listing.name, 'Splitwise');
  assert.equal(p.reviews.length, 2);
  assert.equal(p.iap, null);
  assert.ok(!JSON.stringify(p).includes('Person '));
});

test('competitorMetrics leaves out the metrics of a failed part', async () => {
  const ok = await pullApp({ id: '7', group: 'tracker', name: 'T' }, { ...OPTS, fetchImpl: router() });
  const bad = await pullApp({ id: '8', group: 'tracker', name: 'U' }, { ...OPTS, fetchImpl: router({ pageThrows: true }) });
  const m = competitorMetrics([ok, bad], '2026-12-13');
  const ids = m.map((x) => x.id);
  for (const k of ['rating', 'ratingCount', 'version', 'priceUpfront', 'iap', 'listingHash', 'reviewsPulled']) {
    assert.ok(ids.includes(`competitor.${k}:7`), k);
  }
  assert.ok(ids.includes('competitor.rating:8'));
  assert.ok(!ids.includes('competitor.iap:8'));
  assert.ok(!ids.includes('competitor.listingHash:8'));
  for (const x of m) {
    assert.equal(x.def, 1);
    assert.equal(x.source, 'competitors');
    assert.deepEqual(x.window, { from: null, to: '2026-12-13' });
  }
  const byId = Object.fromEntries(m.map((x) => [x.id, x.value]));
  assert.equal(byId['competitor.iap:7'], 'Lifetime \u201cPro\u201d $1,299.99; Splitwise Pro $39.99; Splitwise Pro $4.99');
  assert.equal(byId['competitor.priceUpfront:7'], 'Free');
  assert.equal(byId['competitor.reviewsPulled:7'], 2);
});

test('parseArgs needs --list, --date and --pull', () => {
  assert.throws(() => parseArgs(['--list', 'a', '--date', '2026-12-13']), /--pull is required/);
  assert.throws(() => parseArgs(['--list', 'a', '--date', '13-12-2026', '--pull', 'p']), /--date/);
  const a = parseArgs(['--list', 'a', '--date', '2026-12-13', '--pull', 'p', '--gap-ms', '0']);
  assert.equal(a.gapMs, 0);
});

// ---- Final review fixes ----
const ann = (title, items) => `{"$kind":"Annotation","title":"${title}","summary":"x","items":${JSON.stringify(items)}}`;

test('parseInAppPurchases throws when the IAP items lost their textPair kind (review I1)', () => {
  const html = `[${ann('Seller', [])},${ann('In-App Purchases', [{ $kind: 'TextPair', leadingText: 'Pro', trailingText: '$1.99' }])}]`;
  assert.throws(() => parseInAppPurchases(html), /page shape changed/);
});

test('parseInAppPurchases throws when a purchase annotation was renamed (review I1)', () => {
  const html = `[${ann('Seller', [])},${ann('In-App Purchase Options', [{ $kind: 'textPair', leadingText: 'Pro', trailingText: '$1.99' }])}]`;
  assert.throws(() => parseInAppPurchases(html), /page shape changed/);
});

test('parseInAppPurchases never reads another annotation when key order changes (review M1)', () => {
  const html = `[{"$kind":"Annotation","title":"Age Rating","summary":"4+","items":[{"$kind":"textPair","leadingText":"Ages","trailingText":"4+"}]},` +
    `{"title":"In-App Purchases","$kind":"Annotation","summary":"Yes","items":[{"$kind":"textPair","leadingText":"Pro","trailingText":"$1.99"}]}]`;
  let out;
  try { out = parseInAppPurchases(html); } catch (e) { assert.match(e.message, /page shape changed/); return; }
  assert.deepEqual(out, [{ name: 'Pro', price: '$1.99' }]);
});

test('parseSubtitle throws when the bundle id is not on the page, null only for a real null (review I2)', () => {
  assert.throws(() => parseSubtitle(fix('page-iap.html'), 'com.not.there'), /subtitle anchor not found/);
  assert.equal(parseSubtitle(fix('page-no-iap.html'), 'com.example.tracker'), null);
  assert.equal(parseSubtitle(fix('page-iap.html'), null), null);
});

test('a lost subtitle anchor is a failed part and skips listingHash (review I2)', async () => {
  const look = { resultCount: 1, results: [{ ...LOOKUP.results[0], bundleId: 'com.renamed' }] };
  const fetchImpl = async (u) => {
    if (u.includes('/lookup')) return res(200, look);
    if (u.includes('customerreviews')) return res(200, { feed: {} });
    return res(200, null, fix('page-iap.html'));
  };
  const p = await pullApp({ id: '5', group: 'tracker', name: 'T' }, { ...OPTS, fetchImpl });
  assert.match(p.errors.subtitle, /subtitle anchor not found/);
  assert.equal(p.iap.length, 3);
  const ids = competitorMetrics([p], '2026-12-13').map((m) => m.id);
  assert.ok(!ids.includes('competitor.listingHash:5'));
  assert.ok(ids.includes('competitor.iap:5'));
});

test('an app with no in-app purchases emits no iap metric, so a lost list never reads as removal (review I1)', async () => {
  const fetchImpl = async (u) => {
    if (u.includes('/lookup')) return res(200, { resultCount: 1, results: [{ ...LOOKUP.results[0], bundleId: 'com.example.tracker' }] });
    if (u.includes('customerreviews')) return res(200, { feed: {} });
    return res(200, null, fix('page-no-iap.html'));
  };
  const p = await pullApp({ id: '6', group: 'tracker', name: 'T' }, { ...OPTS, fetchImpl });
  assert.deepEqual(p.iap, []);
  const ids = competitorMetrics([p], '2026-12-13').map((m) => m.id);
  assert.ok(!ids.includes('competitor.iap:6'));
  assert.ok(ids.includes('competitor.listingHash:6'));
});
