/**
 * Source-level pin (bug-549): the summary and the active screen must render
 * inside GameCurrencyScope, and the component that renders the scope must NOT
 * call useCurrency() itself (it would read the ACCOUNT currency). Only the
 * body component, one level down, may.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.join(__dirname, '..', '..');

const CASES = [
  { file: path.join('components', 'summary', 'GameSummaryContent.tsx'), outer: 'GameSummaryContent', body: 'GameSummaryContentBody' },
  { file: path.join('app', '(tabs)', '(home)', 'game', 'active.tsx'), outer: 'ActiveGameScreen', body: 'ActiveGameScreenBody' },
];

function sliceFrom(source: string, start: number): string {
  const rest = source.slice(start).split(/\r?\n/);
  const out = [rest[0]];
  for (const line of rest.slice(1)) {
    if (line.startsWith('function ') || line.startsWith('export ')) break;
    out.push(line);
  }
  return out.join('\n');
}

describe.each(CASES)('$outer is wrapped in GameCurrencyScope', ({ file, outer, body }) => {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');

  it('the default export renders the scope and never calls useCurrency', () => {
    const start = source.indexOf(`export default function ${outer}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    const slice = sliceFrom(source, start);
    expect(slice).toContain('<GameCurrencyScope game=');
    expect(slice).not.toContain('useCurrency(');
  });

  it('the body component reads useCurrency inside the scope', () => {
    const start = source.indexOf(`function ${body}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(sliceFrom(source, start)).toContain('useCurrency(');
  });
});
