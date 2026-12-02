import * as fs from 'fs';
import * as path from 'path';

/**
 * Guard: every TextInput placeholder uses Colors.dark.textMuted (5.4:1 on #0A0A0A).
 * Literal greys such as '#555' (2.7:1), '#666' (3.5:1) or white at 0.3 (2.6:1) fail
 * WCAG AA for text and drifted between screens before the grey-text tokens.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const DIRS = ['components', 'app'];
const PROP_RE = /placeholderTextColor\s*=\s*(\{[^}]*\}|"[^"]*"|'[^']*')/g;
const ALLOWED_VALUE = '{Colors.dark.textMuted}';

function walk(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx$/.test(entry.name)) out.push(full);
  }
}

describe('placeholder contrast sweep', () => {
  test('every placeholderTextColor is Colors.dark.textMuted', () => {
    const files: string[] = [];
    for (const d of DIRS) walk(path.join(ROOT, d), files);

    let seen = 0;
    const offenders: string[] = [];
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(PROP_RE)) {
        seen++;
        if (m[1].replace(/\s/g, '') !== ALLOWED_VALUE) {
          const line = src.slice(0, m.index).split('\n').length;
          offenders.push(`${path.relative(ROOT, file).replace(/\\/g, '/')}:${line} ${m[1]}`);
        }
      }
    }

    // The sweep must actually find the app's inputs, or it proves nothing.
    expect(seen).toBeGreaterThanOrEqual(20);
    expect(offenders).toEqual([]);
  });
});
