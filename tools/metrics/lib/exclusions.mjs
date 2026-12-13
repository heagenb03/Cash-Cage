import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXCLUSIONS_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'exclusions.local.json',
);

export const DEFAULT_PATTERNS = ['@example\\.com$', 'tmpmail', '^a@x\\.com$'];

export class ExclusionsMissingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ExclusionsMissingError';
  }
}

const norm = (e) => (typeof e === 'string' ? e.trim().toLowerCase() : '');

/** Load the local exclusion list; throws ExclusionsMissingError if absent, unreadable or empty. */
export function loadExclusions(path = EXCLUSIONS_PATH) {
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new ExclusionsMissingError(`Exclusions file not found: ${path}`);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ExclusionsMissingError(`Exclusions file is unreadable (invalid JSON): ${path}`);
  }
  const bad = (what) => new ExclusionsMissingError(`Exclusions file is unreadable (${what}): ${path}`);
  if (data?.emails !== undefined && !Array.isArray(data.emails)) throw bad('emails is not a list');
  if (data?.patterns !== undefined && !Array.isArray(data.patterns)) throw bad('patterns is not a list');
  const version = Number(data?.version ?? 1);
  if (!Number.isFinite(version)) throw bad('version is not a number');
  const emails = new Set((data?.emails ?? []).map(norm).filter(Boolean));
  let patterns;
  try {
    patterns = (data?.patterns ?? []).map((p) => new RegExp(p, 'i'));
  } catch {
    throw new ExclusionsMissingError(`Exclusions file is unreadable (bad pattern): ${path}`);
  }
  if (emails.size === 0 && patterns.length === 0) {
    throw new ExclusionsMissingError(`Exclusions file lists no emails or patterns: ${path}`);
  }
  return { version, emails, patterns };
}

/** True when the user's email is listed or matches a pattern. Empty email is never excluded. */
export function isExcluded(user, ex) {
  const email = norm(user?.email);
  if (!email) return false;
  return ex.emails.has(email) || ex.patterns.some((p) => p.test(email));
}

/** Suggest a first exclusions file for Heagen to review. */
export function buildCandidates(users, seeds) {
  const patterns = DEFAULT_PATTERNS.map((p) => new RegExp(p, 'i'));
  const reasons = {};
  for (const e of seeds?.qaEmails ?? []) {
    const email = norm(e);
    if (email) reasons[email] = 'qa account';
  }
  for (const u of users ?? []) {
    const email = norm(u?.email);
    if (!email || reasons[email]) continue;
    if (patterns.some((p) => p.test(email))) reasons[email] = 'test pattern';
  }
  const emails = Object.keys(reasons).sort();
  const _reasons = {};
  for (const e of emails) _reasons[e] = reasons[e];
  return { version: 1, emails, patterns: [...DEFAULT_PATTERNS], _reasons };
}
