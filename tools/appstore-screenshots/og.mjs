// Renders the share page's link-preview image (og:image) to public/og-share.png.
// Usage: node og.mjs
import puppeteer from 'puppeteer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSlide } from './render.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const OG_SIZE = { width: 1200, height: 630 };
export const OG_OUT = path.join(here, '..', '..', 'public', 'og-share.png');

export async function renderOgCard(browser, outPath = OG_OUT) {
  await renderSlide(browser, {
    template: path.join(here, 'templates', 'og-card.html'),
    data: {},
    ...OG_SIZE,
    outPath,
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const browser = await puppeteer.launch();
  try {
    await renderOgCard(browser);
    console.log(`rendered ${OG_OUT}`);
  } finally {
    await browser.close();
  }
}
