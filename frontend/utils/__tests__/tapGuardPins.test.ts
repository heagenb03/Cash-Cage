/**
 * Source-level pins for the Home screen's navigating taps: a revert to a plain
 * handler (no single-flight, no nav lock) lets fast repeat taps push twice.
 */
import fs from 'fs';
import path from 'path';

const HOME = path.join(__dirname, '..', '..', 'app', '(tabs)', '(home)', 'index.tsx');
const source = fs.readFileSync(HOME, 'utf8').replace(/\r\n/g, '\n');

/** Source of one top-level `const <name> =` declaration, up to the next `  const ` at the same indent. */
function declaration(name: string): string {
  const start = source.indexOf(`  const ${name} = `);
  expect(start).toBeGreaterThan(-1);
  const next = source.indexOf('\n  const ', start + 1);
  return source.slice(start, next === -1 ? undefined : next);
}

function expectGuarded(name: string): void {
  const decl = declaration(name);
  expect(decl).toContain('useSingleFlight(');
  expect(decl).toMatch(/\{\s*navigates:\s*true\s*\}\s*\)/);
}

describe('Home tap guards', () => {
  it('builds handleCreateNewGame with useSingleFlight and navigates: true', () => {
    expectGuarded('handleCreateNewGame');
  });

  it('builds handleGamePress with useSingleFlight and navigates: true', () => {
    expectGuarded('handleGamePress');
  });
});
