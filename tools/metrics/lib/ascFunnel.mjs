import fs from 'node:fs';

const METRIC_SUFFIX = /\s+(Impressions|Product Page Views|First-Time Downloads)$/;

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

// M/D/YY (US, two-digit year, 20xx) -> YYYY-MM-DD
function toIso(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s.trim());
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

// Export has a metadata preamble (Name/Start Date/End Date, blank line) before the
// "Date,<Source> <Metric> (Unique Devices),..." header. Source key = header minus the
// metric words and the "(Unique Devices)" tail, e.g. "App Store Search".
export function parseAscCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const h = lines.findIndex((l) => l.startsWith('Date,'));
  if (h < 0) throw new Error('ASC CSV: no "Date," header row found');
  const names = splitCsvLine(lines[h]).slice(1).map((c) =>
    c.replace(/\s*\(Unique Devices\)\s*$/, '').replace(METRIC_SUFFIX, '').trim());
  const dates = [];
  const bySource = Object.fromEntries(names.map((n) => [n, []]));
  for (const line of lines.slice(h + 1)) {
    if (!line.trim()) continue;
    const cells = splitCsvLine(line);
    const d = toIso(cells[0]);
    if (!d) continue;
    dates.push(d);
    names.forEach((n, i) => {
      const v = Number(String(cells[i + 1] ?? '').replace(/,/g, ''));
      bySource[n].push(cells[i + 1] === undefined || cells[i + 1].trim() === '' || !Number.isFinite(v) ? 0 : v);
    });
  }
  return { dates, bySource };
}

function readCsv(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error(`cannot read ASC file ${file}: ${e.code ?? e.message}`);
  }
  const parsed = parseAscCsv(text);
  if (parsed.dates.length === 0) throw new Error(`ASC file ${file} has no dated rows`);
  return parsed;
}

function checkCoverage(parsed, file, win) {
  const first = parsed.dates.reduce((a, b) => (b < a ? b : a));
  const last = parsed.dates.reduce((a, b) => (b > a ? b : a));
  if (win.to > last || win.from < first) {
    throw new Error(
      `window ${win.from}..${win.to} is outside ASC file ${file} (dates ${first}..${last})`,
    );
  }
}

// Window is inclusive on both ends; ISO dates compare lexically. Absent column -> 0.
function windowSum(parsed, source, win) {
  const col = parsed.bySource[source];
  let sum = 0;
  parsed.dates.forEach((d, i) => {
    if (col && d >= win.from && d <= win.to) sum += col[i];
  });
  return sum;
}

function windowBreakdown(parsed, win) {
  return Object.fromEntries(Object.keys(parsed.bySource).map((s) => [s, windowSum(parsed, s, win)]));
}

const ratio = (n, d) => (d === 0 ? null : Math.round((n / d) * 1e4) / 1e4);

export function ascFunnel(files, window, source = 'App Store Search') {
  const win = { from: window.from, to: window.to };
  const imp = readCsv(files.impressions);
  const pv = readCsv(files.pageViews);
  const dl = readCsv(files.downloads);
  checkCoverage(imp, files.impressions, win);
  checkCoverage(pv, files.pageViews, win);
  checkCoverage(dl, files.downloads, win);
  const rec = (id, value, breakdown) => {
    const m = { id, value, window: { ...win }, def: 1, source: 'asc' };
    if (breakdown) m.breakdown = breakdown;
    return m;
  };
  // Count metrics: value is the chosen source column's total (matches the README's
  // App Store Search table); breakdown is every source column's window total, chosen one included.
  const I = windowSum(imp, source, win);
  const P = windowSum(pv, source, win);
  const D = windowSum(dl, source, win);
  return [
    rec('store.impressions', I, windowBreakdown(imp, win)),
    rec('store.pageViews', P, windowBreakdown(pv, win)),
    rec('store.downloads', D, windowBreakdown(dl, win)),
    rec('store.viewsPerImpression', ratio(P, I)),
    rec('store.downloadsPerImpression', ratio(D, I)),
    rec('store.downloadsPerView', ratio(D, P)),
  ];
}
