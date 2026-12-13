import fs from 'node:fs';
import path from 'node:path';

export const APP_ID = '6759301097';

export async function itunesRank(term, { appId = APP_ID, country = 'us', fetchImpl = fetch } = {}) {
  const url =
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}` +
    `&entity=software&country=${country}&limit=200`;
  try {
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const results = Array.isArray(body.results) ? body.results : [];
    const idx = results.findIndex((r) => String(r.trackId) === String(appId));
    return {
      term,
      rank: idx >= 0 ? idx + 1 : null,
      topApp: results.length ? (results[0].trackName ?? null) : null,
    };
  } catch (e) {
    return { term, rank: null, topApp: null, error: String(e?.message ?? e) };
  }
}

export async function rankAll(terms, { gapMs = 1000, ...opts } = {}) {
  const out = [];
  for (let i = 0; i < terms.length; i++) {
    if (i > 0 && gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
    out.push(await itunesRank(terms[i], opts));
  }
  return out;
}

export function parseTerms(text) {
  const seen = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (t && !t.startsWith('#')) seen.add(t);
  }
  return [...seen];
}

const cell = (v) => (v === null || v === undefined ? '' : String(v));
const esc = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const quote = (v) => (v === null || v === undefined || v === '' ? '' : `"${String(v).replace(/"/g, '""')}"`);

export function appendHistory(csvPath, date, rows) {
  fs.mkdirSync(path.dirname(csvPath), { recursive: true });
  let out = '';
  if (!fs.existsSync(csvPath) || fs.statSync(csvPath).size === 0) out += 'date,term,popularity,rank,top_app\n';
  for (const r of rows) {
    out += `${[date, esc(r.term), cell(r.popularity), cell(r.rank), quote(r.topApp)].join(',')}\n`;
  }
  fs.appendFileSync(csvPath, out);
}

export function keywordMetrics(results, pop, date) {
  return results.map((r) => {
    const m = {
      id: `keyword.rank:${r.term}`,
      value: r.rank,
      window: { from: null, to: date },
      def: 1,
      source: 'keywords',
    };
    const p = pop?.[r.term];
    if (typeof p === 'number') m.breakdown = { popularity: p };
    return m;
  });
}
