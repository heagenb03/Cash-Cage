/**
 * Source-level pins for the Home screen's navigating taps: a revert to a plain
 * handler (no single-flight, no nav lock) lets fast repeat taps push twice.
 */
import fs from 'fs';
import path from 'path';

const HOME = path.join(__dirname, '..', '..', 'app', '(tabs)', '(home)', 'index.tsx');
const source = fs.readFileSync(HOME, 'utf8').replace(/\r\n/g, '\n');

function guarded(name: string): RegExp {
  return new RegExp(
    String.raw`const\s+${name}\s*=\s*useSingleFlight\(` +
      String.raw`[\s\S]*?\},\s*\{[^}]*navigates:\s*true[^}]*\}\s*\)`
  );
}

describe('Home tap guards', () => {
  it('builds handleCreateNewGame with useSingleFlight and navigates: true', () => {
    expect(source).toMatch(guarded('handleCreateNewGame'));
  });

  it('builds handleGamePress with useSingleFlight and navigates: true', () => {
    expect(source).toMatch(guarded('handleGamePress'));
  });
});
