import fs from 'node:fs';
import path from 'node:path';

export const APP_ID = '6759301097';

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// iTunes Search allows ~20 calls/min and throttles with 403/429: retry those with backoff.
export async function itunesRank(
  term,
  { appId = APP_ID, country = 'us', fetchImpl = fetch, backoffMs = [10000, 30000], sleep = realSleep } = {},
) {
  const url =
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}` +
    `&entity=software&country=${country}&limit=200`;
  let lastError = 'unknown';
  for (let attempt = 0; attempt <= backoffMs.length; attempt++) {
    if (attempt > 0) await sleep(backoffMs[attempt - 1]);
    try {
      const res = await fetchImpl(url);
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        if (res.status === 403 || res.status === 429) continue;
        break;
      }
      const body = await res.json();
      const results = Array.isArray(body.results) ? body.results : [];
      const idx = results.findIndex((r) => String(r.trackId) === String(appId));
      return {
        term,
        rank: idx >= 0 ? idx + 1 : null,
        topApp: results.length ? (results[0].trackName ?? null) : null,
      };
    } catch (e) {
      lastError = String(e?.message ?? e);
      break;
    }
  }
  return { term, rank: null, topApp: null, error: lastError };
}

export async function rankAll(terms, { gapMs = 3500, ...opts } = {}) {
  const out = [];
  for (let i = 0; i < terms.length; i++) {
    if (i > 0 && gapMs > 0) await realSleep(gapMs);
    out.push(await itunesRank(terms[i], opts));
  }
  return out;
}

export const failedCount = (results) => results.filter((r) => r.error).length;

// A failed term is an error (rank cell "ERR"), never "not ranked".
export function historyRows(results, pop) {
  return results.map((r) => ({
    term: r.term,
    popularity: typeof pop?.[r.term] === 'number' ? pop[r.term] : null,
    rank: r.error ? 'ERR' : r.rank,
    topApp: r.topApp,
  }));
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
  return results.filter((r) => !r.error).map((r) => {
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
