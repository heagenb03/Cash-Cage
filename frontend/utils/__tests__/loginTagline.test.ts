import * as fs from 'fs';
import * as path from 'path';

// Rendering the sign-in screen needs Firebase, Google and Apple auth mocks, so this reads the
// source: the tagline Text and its style must be gone.
describe('sign-in screen', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', '..', 'app', '(auth)', 'login.tsx'), 'utf8');

  it('has no tagline under the wordmark', () => {
    expect(src).not.toContain('Your poker night, sorted.');
    expect(src).not.toMatch(/\btagline\b/);
  });
});
