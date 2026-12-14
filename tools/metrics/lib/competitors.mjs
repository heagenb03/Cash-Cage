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
export function parseSubtitle(html, bundleId) {
  if (!bundleId) return null;
  const re = new RegExp(`"bundleId":"${escRe(bundleId)}"[^{}]{0,300}?"subtitle":("(?:[^"\\\\]|\\\\.)*"|null)`);
  const m = html.match(re);
  return m ? JSON.parse(m[1]) : null;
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

export function parseInAppPurchases(html) {
  if (!html.includes('"$kind":"Annotation"')) throw new Error('page shape changed');
  const at = html.indexOf('"title":"In-App Purchases"');
  if (at < 0) return [];
  const start = html.lastIndexOf('{"$kind":"Annotation"', at);
  const body = start >= 0 ? objectAt(html, start) : null;
  if (!body) throw new Error('page shape changed');
  const items = JSON.parse(body).items ?? [];
  return items
    .filter((it) => it?.$kind === 'textPair')
    .map((it) => ({ name: it.leadingText, price: it.trailingText }));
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
