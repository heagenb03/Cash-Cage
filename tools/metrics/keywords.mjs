#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { rankAll, parseTerms, appendHistory, keywordMetrics, historyRows, failedCount } from './lib/keywords.mjs';

export function parseArgs(argv) {
  const a = { list: null, date: null, popularity: null, history: null, gapMs: 3500 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--list') a.list = argv[++i];
    else if (k === '--date') a.date = argv[++i];
    else if (k === '--popularity') a.popularity = argv[++i];
    else if (k === '--history') a.history = argv[++i];
    else if (k === '--gap-ms') {
      a.gapMs = Number(argv[++i]);
      if (!Number.isFinite(a.gapMs) || a.gapMs < 0) throw new Error('--gap-ms needs a number >= 0');
    } else throw new Error(`unknown argument ${k}`);
  }
  for (const k of ['list', 'date']) if (!a[k]) throw new Error(`--${k} is required`);
  return a;
}

async function main() {
  try {
    const a = parseArgs(process.argv.slice(2));
    const terms = parseTerms(fs.readFileSync(a.list, 'utf8'));
    const pop = a.popularity ? JSON.parse(fs.readFileSync(a.popularity, 'utf8')) : {};
    const results = await rankAll(terms, { appId: '6759301097', country: 'us', gapMs: a.gapMs });
    for (const r of results) if (r.error) process.stderr.write(`rank failed for "${r.term}": ${r.error}\n`);
    const historyPath = a.history ?? path.join(path.dirname(a.list), 'history.csv');
    appendHistory(historyPath, a.date, historyRows(results, pop));
    const failed = failedCount(results);
    process.stdout.write(
      `${JSON.stringify({ metrics: keywordMetrics(results, pop, a.date), failedTerms: failed }, null, 2)}\n`,
    );
    if (failed > 0) {
      process.stderr.write(`${failed} term(s) failed and were left out of the metrics (ERR in history.csv)\n`);
      process.exitCode = 3;
    }
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
