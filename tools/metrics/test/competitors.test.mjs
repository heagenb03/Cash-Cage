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

test('parseSubtitle gives null for a null subtitle, a missing bundle or a broken page', () => {
  assert.equal(parseSubtitle(fix('page-no-iap.html'), 'com.example.tracker'), null);
  assert.equal(parseSubtitle(fix('page-iap.html'), 'com.not.there'), null);
  assert.equal(parseSubtitle(fix('page-broken.html'), 'com.Splitwise.SplitTheRest'), null);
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
