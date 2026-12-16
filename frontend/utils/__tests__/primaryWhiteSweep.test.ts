import * as fs from 'fs';
import * as path from 'path';

/**
 * Guard: primary text on a dark background is Colors.dark.textPrimary (#EBEBEB),
 * never pure white. Pure white stays only on a colored fill (button labels,
 * selected chips, badges) and is listed in ALLOWED as the exact trimmed source
 * line. Each hit consumes one matching entry, so a duplicate line needs two
 * entries, and a swapped line (one allowed removed, another added) fails.
 * Key = path relative to frontend/, forward slashes.
 */
const ALLOWED: Record<string, string[]> = {
  // Both: label on a colored fill. Success (#4CAF50) complete-confirm label, and the active
  // segment label on the #49264F purple pill.
  'app/(tabs)/(home)/game/active.tsx': [
    "color: '#FFFFFF',",
    "segmentTextActive: { color: '#FFFFFF' },",
  ],
  // destructiveButtonText on the red fill, successButtonText on the green fill (identical lines).
  'components/Button.tsx': ["color: '#FFFFFF',", "color: '#FFFFFF',"],
  // destructiveButtonText on the #C04657 red fill.
  'components/ModalButton.tsx': ["color: '#FFFFFF',"],
  // Get Pro label on the purple fill, and the Save pill label on its purple fill.
  'components/paywall/PaywallContent.tsx': ["color: '#FFFFFF',", "color: '#FFFFFF',"],
  // buttonLabel: Update in the App Store label on the #B072BB purple fill.
  'components/UpdateRequiredScreen.tsx': ["color: '#FFFFFF',"],
  // chipTextSelected: label on the selected chip's #49264F purple fill.
  'components/summary/PlayerFilterChips.tsx': ["color: '#FFFFFF',"],
  // Selected Bug/Feature segment label and the check mark on #49264F fills, Send/Done label on the
  // #B072BB fill.
  'app/(tabs)/(profile)/report.tsx': [
    "<Ionicons name=\"checkmark\" size={36} color=\"#FFFFFF\" />",
    "segmentLabelSelected: { color: '#FFFFFF', fontWeight: '600' },",
    "color: '#FFFFFF',",
  ],
};

const ROOT = path.resolve(__dirname, '..', '..');
const DIRS = ['components', 'app'];

// #FFFFFF, #FFF (3-digit only: not followed by another hex digit), case-insensitive,
// plus rgba(255,255,255,0.9) / 0.92 with optional spaces after commas.
const WHITE_RE =
  /#fff(?:fff)?(?![0-9a-f])|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0\.92?\s*\)/gi;

function walk(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
}

function scan(): { hits: Record<string, string[]> } {
  const files: string[] = [];
  for (const d of DIRS) walk(path.join(ROOT, d), files);
  const hits: Record<string, string[]> = {};
  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      WHITE_RE.lastIndex = 0;
      const n = (line.match(WHITE_RE) ?? []).length;
      for (let k = 0; k < n; k++) (hits[rel] ??= []).push(line.trim());
    });
  }
  return { hits };
}

/**
 * Pure matcher. `hits` and `allowed` hold trimmed source lines per file. Each hit
 * consumes one matching unused allowed entry; leftover hits and unused entries
 * are problems.
 */
export function findProblems(
  hits: Record<string, string[]>,
  allowed: Record<string, string[]>,
): string[] {
  const problems: string[] = [];
  const files = new Set([...Object.keys(hits), ...Object.keys(allowed)]);
  for (const rel of files) {
    const unused = [...(allowed[rel] ?? [])];
    for (const line of hits[rel] ?? []) {
      const idx = unused.indexOf(line);
      if (idx === -1) problems.push(`${rel}: pure white not allowed -> ${line}`);
      else unused.splice(idx, 1);
    }
    for (const line of unused) problems.push(`${rel}: ALLOWED entry not found -> ${line}`);
  }
  return problems;
}

describe('primary white sweep', () => {
  it('has no pure-white primary text outside the ALLOWED fills', () => {
    const { hits } = scan();
    expect(findProblems(hits, ALLOWED)).toEqual([]);
  });
});

describe('findProblems', () => {
  const allowed = { 'a.tsx': ["color: '#FFFFFF',", "label: { color: '#FFF' },"] };

  it('exact match passes', () => {
    expect(findProblems({ 'a.tsx': ["label: { color: '#FFF' },", "color: '#FFFFFF',"] }, allowed)).toEqual([]);
  });

  it('net-zero swap fails', () => {
    const hits = { 'a.tsx': ["color: '#FFFFFF',", "title: { color: '#FFFFFF' },"] };
    expect(findProblems(hits, allowed)).toHaveLength(2);
  });

  it('duplicate allowed line needs two entries', () => {
    const hits = { 'a.tsx': ["color: '#FFFFFF',", "color: '#FFFFFF',"] };
    expect(findProblems(hits, { 'a.tsx': ["color: '#FFFFFF',"] })).toHaveLength(1);
    expect(findProblems(hits, { 'a.tsx': ["color: '#FFFFFF',", "color: '#FFFFFF',"] })).toEqual([]);
  });

  it('stale entry and a new file with a white both fail', () => {
    expect(findProblems({}, allowed)).toHaveLength(2);
    expect(findProblems({ 'b.tsx': ["color: '#FFFFFF',"] }, {})).toHaveLength(1);
  });
});
