#!/usr/bin/env node
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { REPORTS_DIR, compareAll, saveMetrics } from './lib/history.mjs';

export function parseArgs(argv) {
  const args = { name: null, dir: REPORTS_DIR, inputs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--name') args.name = argv[++i];
    else if (a === '--dir') args.dir = argv[++i];
    else if (a === '--in') args.inputs.push(argv[++i]);
    else throw new Error(`unknown argument ${a}`);
  }
  if (!args.name) throw new Error('--name is required');
  if (!args.inputs.length) throw new Error('at least one --in is required');
  return args;
}

export function mergeMetrics(arrays) {
  const seen = new Set();
  const out = [];
  for (const arr of arrays) {
    for (const m of arr) {
      if (seen.has(m.id)) throw new Error(`duplicate metric id across inputs: ${m.id}`);
      seen.add(m.id);
      out.push(m);
    }
  }
  return out;
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    const arrays = args.inputs.map((f) => {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (!Array.isArray(j.metrics)) throw new Error(`${f}: no metrics array`);
      return j.metrics;
    });
    const metrics = mergeMetrics(arrays);
    const compared = compareAll(args.dir, metrics, args.name);
    saveMetrics(args.dir, args.name, metrics);
    process.stdout.write(JSON.stringify(compared, null, 2) + '\n');
  } catch (e) {
    process.stderr.write(`report: ${e.message}\n`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
