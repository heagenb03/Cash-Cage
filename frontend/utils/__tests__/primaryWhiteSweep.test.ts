import * as fs from 'fs';
import * as path from 'path';

/**
 * Guard: primary text on a dark background is Colors.dark.textPrimary (#EBEBEB),
 * never pure white. Pure white stays only on a colored fill (button labels,
 * selected chips, badges) and is listed in ALLOWED with its expected count.
 * Key = path relative to frontend/, forward slashes.
 */
const ALLOWED: Record<string, number> = {
  // Both: label on a colored fill. Success (#4CAF50) complete-confirm label, and the active
  // segment label on the #49264F purple pill.
  'app/(tabs)/(home)/game/active.tsx': 2,
  // destructiveButtonText on the red fill, successButtonText on the green fill.
  'components/Button.tsx': 2,
  // cancelButtonText (kept pure white per spec; button is transparent with a grey outline, no fill) and destructiveButtonText (red fill).
  'components/ModalButton.tsx': 2,
  // chipTextSelected: label on the selected chip's #49264F purple fill.
  'components/summary/PlayerFilterChips.tsx': 1,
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
      for (let k = 0; k < n; k++) (hits[rel] ??= []).push(`${rel}:${i + 1}`);
    });
  }
  return { hits };
}

describe('primary white sweep', () => {
  it('has no pure-white primary text outside the ALLOWED fills', () => {
    const { hits } = scan();
    const problems: string[] = [];
    for (const [rel, locs] of Object.entries(hits)) {
      const allowed = ALLOWED[rel] ?? 0;
      if (locs.length !== allowed) {
        problems.push(`${rel}: expected ${allowed} pure white, found ${locs.length} -> ${locs.join(', ')}`);
      }
    }
    for (const rel of Object.keys(ALLOWED)) {
      if (!hits[rel]) problems.push(`${rel}: ALLOWED lists ${ALLOWED[rel]} but none found`);
    }
    expect(problems).toEqual([]);
  });
});
