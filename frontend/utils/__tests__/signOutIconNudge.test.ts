import fs from 'fs';
import path from 'path';

// bug-690: log-out-outline's ink weight sits 1.25pt left of the Settings icon column (measured on an
// iPhone 16 screenshot; every icon box is centred at the same x). The row icon is nudged; the modal's is not.
const src = fs
  .readFileSync(path.join(__dirname, '..', '..', 'app', '(tabs)', '(profile)', 'settings.tsx'), 'utf8')
  .replace(/\r\n/g, '\n');

describe('Settings Sign Out icon (bug-690)', () => {
  it('nudges the 24pt Sign Out row icon right by its measured optical offset', () => {
    const m = src.match(/<Ionicons\s+name="log-out-outline"\s+size=\{24\}[\s\S]*?\/>/);
    expect(m).not.toBeNull();
    expect(m![0]).toMatch(/translateX:\s*1\.25/);
  });

  it('leaves the 32pt Sign Out modal icon un-nudged', () => {
    const m = src.match(/<Ionicons\s+name="log-out-outline"\s+size=\{32\}[\s\S]*?\/>/);
    expect(m).not.toBeNull();
    expect(m![0]).not.toMatch(/translateX/);
  });
});
