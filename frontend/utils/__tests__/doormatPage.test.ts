/** @jest-environment node */
// Behaviour of public/g/index.html, the page a shared game link opens when
// Cash Cage is not installed. The page's inline script runs for real in jsdom.
// Spec: docs/superpowers/specs/2026-12-07-shared-game-page-pitch-design.md
import fs from 'fs';
import path from 'path';
import { JSDOM, VirtualConsole } from 'jsdom';

const HTML = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'public', 'g', 'index.html'),
  'utf8',
);
const ID = 'a'.repeat(20);
const BASE = `https://cashcage-app.web.app/g/${ID}`;
const APP_STORE = 'https://apps.apple.com/app/id6759301097';
const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const STRIP_SRCS = [
  '/img/share/share-pay.webp',
  '/img/share/who-pays.webp',
  '/img/share/stats.webp',
  '/img/share/settle-modes.webp',
];
const EXPIRED_HEADLINE = 'This shared game link has expired';

function load(url: string, ua = DESKTOP_UA) {
  const writeText = jest.fn().mockResolvedValue(undefined);
  // jsdom cannot navigate; it reports each attempt as a "navigation" error.
  const navigations: string[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => {
    if (/navigation/i.test(e.message)) navigations.push(e.message);
    else throw e;
  });
  // jsdom ignores the top-level userAgent option; beforeParse is the only
  // point where the getter can still be replaced before the inline script runs.
  const dom = new JSDOM(HTML, {
    url,
    runScripts: 'dangerously',
    virtualConsole,
    beforeParse(w) {
      Object.defineProperty(w.navigator, 'userAgent', { get: () => ua, configurable: true });
      Object.defineProperty(w.navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });
    },
  });
  const { document } = dom.window;
  const text = (sel: string) => document.querySelector(sel)?.textContent?.trim() ?? null;
  return { document, window: dom.window, ua: dom.window.navigator.userAgent, writeText, text, navigations };
}

describe('shared-game page (public/g/index.html)', () => {
  it('default page shows the strip, T2 copy, badge, note and host line', () => {
    const { document, text } = load(BASE);
    const imgs = [...document.querySelectorAll('#strip img')];
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(STRIP_SRCS);
    for (const i of imgs) expect(i.getAttribute('alt')).toMatch(/^[A-Z][^_]*: [a-z]/);

    const dots = document.querySelector('#dots');
    expect(dots?.children.length).toBe(4);
    expect(dots?.getAttribute('aria-hidden')).toBe('true');

    expect(text('#headline')).toBe('Someone shared a poker game with you');
    expect(text('#lede')).toBe('Get the free app to open it.');

    const cta = document.querySelector('#cta');
    expect(cta?.tagName).toBe('A');
    expect(cta?.getAttribute('href')).toBe(APP_STORE);
    expect(
      cta?.querySelector('img[src="/img/share/app-store-badge.svg"][alt="Download on the App Store"]'),
    ).not.toBeNull();
    expect(Number(cta?.querySelector('img')?.getAttribute('height'))).toBeGreaterThanOrEqual(40);

    expect(text('#note')).toBe('Already have it? Tap or hold down the original link again.');
    expect(text('#host b')).toBe('Hosting next time?');
    expect(text('#host span')).toBe('Free to use, and new accounts get 30 days of Pro.');
  });

  it('every asset src on the page is absolute', () => {
    // firebase.json rewrites /g/** to /g/index.html: a relative src under
    // /g/<id> is served this HTML page instead of the image.
    const { document } = load(BASE);
    const srcs = [...document.querySelectorAll('img')].map((i) => i.getAttribute('src') ?? '');
    expect(srcs.length).toBeGreaterThan(0);
    for (const s of srcs) expect(s.startsWith('/')).toBe(true);
  });

  it('tapping the badge image copies the CC- token, then goes to the store', async () => {
    const { document, window, writeText, navigations } = load(BASE);
    const img = document.querySelector('#cta img');
    expect(img).not.toBeNull();
    img!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(writeText).toHaveBeenCalledWith(`CC-${ID}`);
    await new Promise((r) => setTimeout(r, 0));
    expect(navigations.length).toBe(1);
  });

  it('expired link: message only plus badge', () => {
    const { document, window, writeText, text } = load(`${BASE}?e=1`);
    expect(text('#headline')).toBe(EXPIRED_HEADLINE);
    expect(text('#lede')).toBe('Links last 30 days. Ask whoever sent it to share the game again.');
    for (const sel of ['#strip', '#dots', '#host', '#note']) {
      expect(document.querySelector(sel)).toBeNull();
    }
    const img = document.querySelector('#cta img');
    expect(img).not.toBeNull();
    img!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(writeText).not.toHaveBeenCalled();
  });

  it('lights the last dot when the strip is scrolled to its end', () => {
    // The last tile can never snap to the start (max scrollLeft < 3 steps on
    // phones and desktop), so the end of the strip must count as the last item.
    const { document, window } = load(BASE);
    const strip = document.getElementById('strip')!;
    Object.defineProperty(strip, 'scrollWidth', { value: 878, configurable: true });
    Object.defineProperty(strip, 'clientWidth', { value: 375, configurable: true });
    Object.defineProperty(strip, 'scrollLeft', { value: 503, configurable: true, writable: true });
    for (const tile of strip.children) {
      (tile as HTMLElement).getBoundingClientRect = () => ({ width: 200 }) as DOMRect;
    }
    strip.dispatchEvent(new window.Event('scroll'));
    const on = [...document.getElementById('dots')!.children].map((d) => d.className === 'on');
    expect(on).toEqual([false, false, false, true]);
  });

  it('only the short expired page is centred vertically', () => {
    // The full pitch is top-led (approved mockup C1); centring it leaves a gap
    // above the strip on tall phones.
    expect(load(BASE).document.body.classList.contains('centred')).toBe(false);
    expect(load(`${BASE}?e=1`).document.body.classList.contains('centred')).toBe(true);
  });

  // No host line: "Hosting next time? ... 30 days of Pro" pitches an app this same page says
  // Android cannot install (ultra review 3.1).
  it('android: iOS-only notice, strip kept, no host line', () => {
    const { document, ua, text } = load(BASE, ANDROID_UA);
    expect(/android/i.test(ua)).toBe(true);
    expect(text('#lede')).toBe('Cash Cage is iOS only');
    expect(document.querySelector('#cta')).toBeNull();
    expect(text('.cta--off')).toBe('Play Store coming soon');
    expect(document.querySelector('#note')).toBeNull();
    expect(document.querySelectorAll('#strip img').length).toBe(4);
    expect(document.querySelector('#host')).toBeNull();
  });

  it('android with an expired link shows the android page', () => {
    const { ua, text } = load(`${BASE}?e=1`, ANDROID_UA);
    expect(/android/i.test(ua)).toBe(true);
    expect(text('#lede')).toBe('Cash Cage is iOS only');
    expect(text('#headline')).not.toBe(EXPIRED_HEADLINE);
  });
});
