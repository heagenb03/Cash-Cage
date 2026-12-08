/**
 * Guards WCAG AA text contrast (4.5:1) for hard-coded text colours.
 *
 * Every `color: '#RRGGBB'` style in app/ and components/ is measured against the
 * card fill (#1A1A1A), the lighter of the two dark surfaces and so the worse case.
 * Text colours sitting on a coloured fill (dark text on buttons) are allowlisted.
 * Found in E5 (2026-12-07): #C04657 error/destructive text measured 3.53:1.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..', '..');
const CARD = '1A1A1A';
// Dark text drawn on purple/green/red button fills, never on the canvas or cards.
const ON_FILL = new Set(['0A0A0A', '000000']);

function luminance(hex: string): number {
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sourceFiles(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe('text contrast', () => {
  it('measures the known failure correctly', () => {
    expect(contrast('C04657', CARD)).toBeLessThan(4.5);
    expect(contrast('DE6170', CARD)).toBeGreaterThanOrEqual(4.5);
  });

  it('every hard-coded text colour reaches 4.5:1 on cards', () => {
    const failures: string[] = [];
    for (const file of [...sourceFiles(path.join(ROOT, 'app')), ...sourceFiles(path.join(ROOT, 'components'))]) {
      fs.readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          for (const m of line.matchAll(/(?<![A-Za-z])color:\s*'#([0-9A-Fa-f]{6})'/g)) {
            const hex = m[1].toUpperCase();
            if (ON_FILL.has(hex)) continue;
            const ratio = contrast(hex, CARD);
            if (ratio < 4.5) failures.push(`${path.relative(ROOT, file)}:${i + 1} #${hex} ${ratio.toFixed(2)}:1`);
          }
        });
    }
    expect(failures).toEqual([]);
  });
});
