// Crops the top of four iPhone store slides into the small WebPs that
// public/g/index.html (the no-app shared-game page) shows in its strip.
// Re-run after the store set changes: node share-strip.mjs
//
// Each output is the top 1290 * 616 / 400 ≈ 1987 px of a 1290x2796 slide,
// scaled to 400 wide: the slide's own headline plus the top of the phone.
// 400 px is 2x the strip tile's 200 css px.
import puppeteer from 'puppeteer';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SLIDES_DIR = path.join(here, 'dist', 'iphone-6_9');
export const STRIP_OUT = path.join(here, '..', '..', 'public', 'img', 'share');
export const STRIP_SIZE = { width: 400, height: 616 };
const MAX_BYTES = 60 * 1024;

// Page order. alt = "<slide label>: <slide headline>", read off each slide.
export const STRIP_SHOTS = [
  { src: 'slide-3.png', out: 'share-pay.webp', alt: 'Share & Pay: tap the link, pay in one tap' },
  { src: 'slide-1.png', out: 'who-pays.webp', alt: 'Settle up: who pays who and how' },
  { src: 'slide-2.png', out: 'stats.webp', alt: 'Poker Stats: know your table game after game' },
  { src: 'slide-5.png', out: 'settle-modes.webp', alt: 'Two Ways to Settle: direct or banker, your call' },
];

async function renderOne(browser, srcPath, outPath) {
  const page = await browser.newPage();
  try {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err));
    await page.setViewport({ ...STRIP_SIZE, deviceScaleFactor: 1 });
    // Inlined: a setContent page is about:blank, which may not load file:// URLs.
    const src = `data:image/png;base64,${(await readFile(srcPath)).toString('base64')}`;
    await page.setContent(
      `<html><body style="margin:0;background:#0A0A0A"><img id="s" src="${src}" style="width:${STRIP_SIZE.width}px;display:block"></body></html>`,
      { waitUntil: 'load' },
    );
    const loaded = await page.$eval('#s', (img) => img.complete && img.naturalWidth > 0);
    if (!loaded) throw new Error(`Slide did not load: ${srcPath}`);
    if (pageErrors.length > 0) throw new Error(`Render of ${srcPath} threw: ${pageErrors[0].message}`);

    // Highest quality that fits the byte budget.
    for (const quality of [80, 72, 64, 56]) {
      await page.screenshot({
        path: outPath,
        type: 'webp',
        quality,
        clip: { x: 0, y: 0, ...STRIP_SIZE },
      });
      if ((await stat(outPath)).size < MAX_BYTES) return;
    }
    throw new Error(`${outPath} is over ${MAX_BYTES} bytes even at quality 56`);
  } finally {
    await page.close();
  }
}

/** Renders every strip shot into outDir and returns the written paths, in page order. */
export async function renderStrip(browser, outDir = STRIP_OUT) {
  await mkdir(outDir, { recursive: true });
  const written = [];
  for (const shot of STRIP_SHOTS) {
    const outPath = path.join(outDir, shot.out);
    await renderOne(browser, path.join(SLIDES_DIR, shot.src), outPath);
    written.push(outPath);
  }
  return written;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const browser = await puppeteer.launch();
  try {
    for (const p of await renderStrip(browser)) console.log(`rendered ${p}`);
  } finally {
    await browser.close();
  }
}
