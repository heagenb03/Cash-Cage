import crypto from 'node:crypto';

// Group 3 (bill splitters) reviews are kept only when they mention one of these (spec, case-insensitive).
export const SPLITTER_TERMS = ['poker', 'cards', 'card game', 'game night', 'chips', 'buy-in', 'buy in', 'buyin'];

const GROUPS = new Set(['tracker', 'splitter']);

// One app per line: <id>\t<group>\t<name>. '#' comments and blank lines are skipped.
export function parseCompetitors(text) {
  const out = [];
  const seen = new Set();
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const [id, group, ...rest] = line.split('\t');
    const name = rest.join('\t').trim();
    if (!/^\d+$/.test(id ?? '') || !GROUPS.has(group) || !name) throw new Error(`bad line ${i + 1}: ${line}`);
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, group, name });
  });
  return out;
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The page lists ~20 apps (its own plus "similar apps" shelves), each with a subtitle: anchor on the bundle id.
// A real null subtitle returns null; a lost anchor throws, so it can never read as "subtitle removed".
export function parseSubtitle(html, bundleId) {
  if (!bundleId) return null;
  const re = new RegExp(`"bundleId":"${escRe(bundleId)}"[^{}]{0,300}?"subtitle":("(?:[^"\\\\]|\\\\.)*"|null)`);
  const m = html.match(re);
  if (!m) throw new Error('subtitle anchor not found');
  return JSON.parse(m[1]);
}

// Returns the JSON object text starting at `start` ('{'), skipping braces inside strings.
function objectAt(text, start) {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

// Any sign that the page changed shape throws, so a lost list can never read as "purchases removed".
export function parseInAppPurchases(html) {
  if (!html.includes('"$kind":"Annotation"')) throw new Error('page shape changed');
  const at = html.indexOf('"title":"In-App Purchases"');
  if (at < 0) {
    // A renamed purchase annotation ("In-App Purchase Options", ...) is a shape change, not "no purchases".
    if (/"title":"[^"]*purchase[^"]*"/i.test(html)) throw new Error('page shape changed');
    return [];
  }
  const start = html.lastIndexOf('{', at);
  const body = start >= 0 ? objectAt(html, start) : null;
  if (!body) throw new Error('page shape changed');
  const obj = JSON.parse(body);
  if (obj.$kind !== 'Annotation' || obj.title !== 'In-App Purchases') throw new Error('page shape changed');
  const pairs = (obj.items ?? []).filter(
    (it) => it?.$kind === 'textPair' && typeof it.leadingText === 'string' && typeof it.trailingText === 'string',
  );
  if (!pairs.length) throw new Error('page shape changed');
  return pairs.map((it) => ({ name: it.leadingText, price: it.trailingText }));
}

// Review feed entries -> reviews. The author is never copied. Entries without a rating (app info) are skipped.
export function normalizeReviews(feed) {
  const raw = feed?.feed?.entry;
  const entries = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return entries
    .filter((e) => e?.['im:rating']?.label !== undefined)
    .map((e) => ({
      id: String(e.id?.label ?? ''),
      rating: Number(e['im:rating'].label),
      version: e['im:version']?.label ?? '',
      date: e.updated?.label ?? '',
      title: e.title?.label ?? '',
      text: e.content?.label ?? '',
    }));
}

export function filterReviews(reviews, terms) {
  const lower = terms.map((t) => t.toLowerCase());
  return reviews.filter((r) => {
    const s = `${r.title}\n${r.text}`.toLowerCase();
    return lower.some((t) => s.includes(t));
  });
}

export function listingHash(subtitle, description) {
  return crypto.createHash('sha256').update(`${subtitle ?? ''}\n${description}`).digest('hex').slice(0, 12);
}

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

// GET with the keyword script's throttle policy: 403/429 are retried with backoff, other failures are returned.
async function getWithRetry(url, { fetchImpl = fetch, sleep = realSleep, backoffMs = [10000, 30000], init } = {}) {
  let error = 'unknown';
  for (let attempt = 0; attempt <= backoffMs.length; attempt++) {
    if (attempt > 0) await sleep(backoffMs[attempt - 1]);
    try {
      const res = await fetchImpl(url, init);
      if (res.ok) return { res };
      error = `HTTP ${res.status}`;
      if (res.status === 403 || res.status === 429) continue;
      return { error, status: res.status };
    } catch (e) {
      return { error: String(e?.message ?? e) };
    }
  }
  return { error };
}

export async function lookupApp(id, opts = {}) {
  const got = await getWithRetry(`https://itunes.apple.com/lookup?id=${id}&country=us`, opts);
  if (got.error) return { ok: false, error: got.error };
  try {
    const r = (await got.res.json())?.results?.[0];
    if (!r) return { ok: false, error: 'not found in us store' };
    return {
      ok: true,
      listing: {
        name: r.trackName ?? null,
        seller: r.sellerName ?? null,
        bundleId: r.bundleId ?? null,
        description: r.description ?? '',
        rating: r.averageUserRating ?? null,
        ratingCount: r.userRatingCount ?? 0,
        version: r.version ?? null,
        versionDate: r.currentVersionReleaseDate ?? null,
        releaseNotes: r.releaseNotes ?? '',
        price: r.formattedPrice ?? null,
      },
    };
  } catch (e) {
    return { ok: false, error: `bad lookup reply: ${e.message}` };
  }
}

// Apple serves pages 1-10 (50 each); a 400 or an empty page past page 1 is the end of the feed.
export async function fetchReviews(id, { gapMs = 3500, maxPages = 10, sleep = realSleep, ...opts } = {}) {
  const byId = new Map();
  for (let p = 1; p <= maxPages; p++) {
    if (p > 1 && gapMs > 0) await sleep(gapMs);
    const url = `https://itunes.apple.com/us/rss/customerreviews/page=${p}/id=${id}/sortby=mostrecent/json`;
    const got = await getWithRetry(url, { sleep, ...opts });
    if (got.error) {
      if (p > 1 && got.status === 400) break;
      return { ok: false, error: p === 1 ? got.error : `page ${p}: ${got.error}`, reviews: [...byId.values()] };
    }
    let reviews;
    try {
      reviews = normalizeReviews(await got.res.json());
    } catch (e) {
      return { ok: false, error: `page ${p}: bad reply: ${e.message}`, reviews: [...byId.values()] };
    }
    if (!reviews.length) break;
    for (const r of reviews) if (!byId.has(r.id)) byId.set(r.id, r);
  }
  return { ok: true, reviews: [...byId.values()] };
}

export async function fetchPage(id, bundleId, opts = {}) {
  const got = await getWithRetry(`https://apps.apple.com/us/app/id${id}`, {
    ...opts,
    init: { headers: { 'user-agent': UA, 'accept-language': 'en-US' } },
  });
  if (got.error) return { ok: false, error: got.error };
  try {
    const html = await got.res.text();
    const iap = parseInAppPurchases(html);
    try {
      return { ok: true, subtitle: parseSubtitle(html, bundleId), iap };
    } catch (e) {
      return { ok: true, subtitle: null, iap, subtitleError: String(e?.message ?? e) };
    }
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

export async function pullApp(app, { gapMs = 3500, sleep = realSleep, ...opts } = {}) {
  const errors = {};
  const pause = () => (gapMs > 0 ? sleep(gapMs) : undefined);
  const look = await lookupApp(app.id, { sleep, ...opts });
  if (!look.ok) errors.lookup = look.error;
  await pause();
  const rev = await fetchReviews(app.id, { gapMs, sleep, ...opts });
  if (!rev.ok) errors.reviews = rev.error;
  await pause();
  const page = await fetchPage(app.id, look.listing?.bundleId ?? null, { sleep, ...opts });
  if (!page.ok) errors.page = page.error;
  else if (page.subtitleError) errors.subtitle = page.subtitleError;
  const splitter = app.group === 'splitter';
  const reviews = rev.reviews ? (splitter ? filterReviews(rev.reviews, SPLITTER_TERMS) : rev.reviews) : null;
  return {
    id: app.id,
    name: app.name,
    group: app.group,
    listing: look.ok ? look.listing : null,
    subtitle: page.ok ? page.subtitle : null,
    iap: page.ok ? page.iap : null,
    reviews,
    reviewFilter: splitter ? SPLITTER_TERMS : null,
    errors,
  };
}

// A part with an error emits none of its metrics, so a failure never reads as a change.
export function competitorMetrics(pulls, date) {
  const out = [];
  const add = (name, id, value) =>
    out.push({ id: `competitor.${name}:${id}`, value, window: { from: null, to: date }, def: 1, source: 'competitors' });
  for (const p of pulls) {
    const { lookup, reviews, page, subtitle } = p.errors;
    if (!lookup) {
      add('rating', p.id, p.listing.rating);
      add('ratingCount', p.id, p.listing.ratingCount);
      add('version', p.id, p.listing.version);
      add('priceUpfront', p.id, p.listing.price);
    }
    // No iap metric for an empty list: an app that shows none and a list the parser lost look alike.
    if (!page && p.iap.length) add('iap', p.id, [...new Set(p.iap.map((i) => `${i.name} ${i.price}`))].sort().join('; '));
    if (!lookup && !page && !subtitle) add('listingHash', p.id, listingHash(p.subtitle, p.listing.description));
    if (!reviews) add('reviewsPulled', p.id, p.reviews.length);
  }
  return out;
}

export const failedParts = (pulls) => pulls.reduce((n, p) => n + Object.keys(p.errors).length, 0);
