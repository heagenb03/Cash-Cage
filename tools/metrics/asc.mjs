#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ascFunnel } from './lib/ascFunnel.mjs';

export function parseArgs(argv) {
  const a = { dir: null, from: null, to: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--dir') a.dir = argv[++i];
    else if (k === '--from') a.from = argv[++i];
    else if (k === '--to') a.to = argv[++i];
    else throw new Error(`unknown argument ${k}`);
  }
  for (const k of ['dir', 'from', 'to']) if (!a[k]) throw new Error(`--${k} is required`);
  for (const k of ['from', 'to']) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a[k])) throw new Error(`--${k} needs a YYYY-MM-DD date`);
  }
  if (a.from > a.to) throw new Error('--from must not be after --to');
  return a;
}

function main() {
  try {
    const a = parseArgs(process.argv.slice(2));
    const files = {
      impressions: path.join(a.dir, 'impressions.csv'),
      pageViews: path.join(a.dir, 'page-views.csv'),
      downloads: path.join(a.dir, 'downloads.csv'),
    };
    const metrics = ascFunnel(files, { from: a.from, to: a.to });
    process.stdout.write(`${JSON.stringify({ metrics }, null, 2)}\n`);
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
