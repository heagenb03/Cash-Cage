#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCompetitors, pullApp, competitorMetrics, failedParts, SPLITTER_TERMS } from './lib/competitors.mjs';

export function parseArgs(argv) {
  const a = { list: null, date: null, pull: null, gapMs: 3500 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--list') a.list = argv[++i];
    else if (k === '--date') a.date = argv[++i];
    else if (k === '--pull') a.pull = argv[++i];
    else if (k === '--gap-ms') {
      a.gapMs = Number(argv[++i]);
      if (!Number.isFinite(a.gapMs) || a.gapMs < 0) throw new Error('--gap-ms needs a number >= 0');
    } else throw new Error(`unknown argument ${k}`);
  }
  for (const k of ['list', 'date', 'pull']) if (!a[k]) throw new Error(`--${k} is required`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date)) throw new Error('--date must be YYYY-MM-DD');
  return a;
}

async function main() {
  let a;
  let apps;
  try {
    a = parseArgs(process.argv.slice(2));
    apps = parseCompetitors(fs.readFileSync(a.list, 'utf8'));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
  const pulls = [];
  for (let i = 0; i < apps.length; i++) {
    if (i > 0 && a.gapMs > 0) await new Promise((r) => setTimeout(r, a.gapMs));
    const p = await pullApp(apps[i], { gapMs: a.gapMs });
    for (const [part, reason] of Object.entries(p.errors)) {
      process.stderr.write(`${part} failed for "${p.name}": ${reason}\n`);
    }
    pulls.push(p);
  }
  fs.mkdirSync(path.dirname(a.pull), { recursive: true });
  fs.writeFileSync(a.pull, `${JSON.stringify({ date: a.date, splitterFilter: SPLITTER_TERMS, apps: pulls }, null, 2)}\n`);
  const failed = failedParts(pulls);
  process.stdout.write(`${JSON.stringify({ metrics: competitorMetrics(pulls, a.date), failedParts: failed }, null, 2)}\n`);
  if (failed > 0) {
    process.stderr.write(`${failed} part(s) failed; their metrics were left out (see the pull file's errors)\n`);
    process.exitCode = 3;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
