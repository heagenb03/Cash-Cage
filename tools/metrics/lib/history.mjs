import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const REPORTS_DIR = path.join(repoRoot, 'docs', 'metrics', 'reports');

export function saveMetrics(dir, name, metrics) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  const body = JSON.stringify({ savedAt: new Date().toISOString(), metrics }, null, 2);
  try {
    fs.writeFileSync(file, body, { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error(`refusing to overwrite ${file}`);
    throw e;
  }
  return file;
}

export function previousFor(dir, metric, before) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return { status: 'none' };
  }
  const candidates = names
    .filter((n) => n.endsWith('.json') && n.slice(0, -5) < before)
    .sort()
    .reverse();
  for (const n of candidates) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
    } catch {
      continue;
    }
    const found = Array.isArray(data?.metrics) && data.metrics.find((m) => m?.id === metric.id);
    if (!found) continue;
    if (found.def !== metric.def) return { status: 'definition-changed', file: n };
    return { status: 'ok', value: found.value, file: n };
  }
  return { status: 'none' };
}

export function compareAll(dir, metrics, before) {
  return metrics.map((m) => ({ ...m, previous: previousFor(dir, m, before) }));
}
