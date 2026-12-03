import Colors from '@/constants/Colors';

const BACKGROUNDS = ['#0A0A0A', '#1A1A1A', '#242424'];

function hexChannels(hex: string): number[] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function luminance([r, g, b]: number[]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast of an rgba(r,g,b,a) foreground composited over an opaque hex background. */
function ratio(fg: string, bgHex: string): number {
  const m = fg.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/);
  if (!m) throw new Error(`not an rgba colour: ${fg}`);
  const a = Number(m[4]);
  const bg = hexChannels(bgHex);
  const fgRgb = [1, 2, 3].map((i, k) => Math.round(bg[k] + a * (Number(m[i]) - bg[k])));
  const l1 = luminance(fgRgb);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('grey text tokens', () => {
  test('textMuted is >= 4.5:1 on canvas, card and sheet row', () => {
    for (const bg of BACKGROUNDS) {
      expect(ratio(Colors.dark.textMuted, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('textSecondary is >= 7:1 on the same backgrounds', () => {
    for (const bg of BACKGROUNDS) {
      expect(ratio(Colors.dark.textSecondary, bg)).toBeGreaterThanOrEqual(7);
    }
  });

  test('token values are pinned', () => {
    expect(Colors.dark.textMuted).toBe('rgba(255,255,255,0.5)');
    expect(Colors.dark.textSecondary).toBe('rgba(255,255,255,0.7)');
  });
});

/** WCAG contrast of two opaque hex colours. */
function hexRatio(fgHex: string, bgHex: string): number {
  const l1 = luminance(hexChannels(fgHex));
  const l2 = luminance(hexChannels(bgHex));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('tab bar', () => {
  test('inactive tab grey is pinned', () => {
    expect(Colors.dark.tabIconDefault).toBe('#858585');
  });

  test('inactive tab grey is >= 4.5:1 on the #0A0A0A tab bar', () => {
    expect(hexRatio(Colors.dark.tabIconDefault, '#0A0A0A')).toBeGreaterThanOrEqual(4.5);
  });
});
