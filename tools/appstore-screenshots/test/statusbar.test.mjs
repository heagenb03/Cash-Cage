import test from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { pasteStatusBar } from '../statusbar.mjs';

// Solid-colour PNG of the given size, drawn on a canvas and exported losslessly.
async function solidPng(page, width, height, rgb) {
  const dataUrl = await page.evaluate(
    ({ width, height, rgb }) => {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d');
      ctx.fillStyle = `rgb(${rgb.join(',')})`;
      ctx.fillRect(0, 0, width, height);
      return c.toDataURL('image/png');
    },
    { width, height, rgb },
  );
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

// Width, height and the RGB of every row's first and last pixel.
async function rows(page, png) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    const px = (x, y) => [...d.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
    const out = [];
    for (let y = 0; y < img.height; y++) out.push([px(0, y), px(img.width - 1, y)]);
    return { width: img.width, height: img.height, out };
  }, png.toString('base64'));
}

test('pasteStatusBar copies the top rows from the bar source and keeps the rest', async () => {
  const browser = await puppeteer.launch();
  try {
    const page = await browser.newPage();
    const target = await solidPng(page, 40, 30, [200, 0, 0]);
    const bar = await solidPng(page, 40, 30, [0, 0, 200]);
    const result = await pasteStatusBar(target, bar, 10);
    const r = await rows(page, result);
    assert.equal(r.width, 40);
    assert.equal(r.height, 30);
    for (let y = 0; y < 30; y++) {
      const want = y < 10 ? [0, 0, 200] : [200, 0, 0];
      assert.deepEqual(r.out[y], [want, want], `row ${y}`);
    }
  } finally {
    await browser.close();
  }
});

test('pasteStatusBar refuses a bar source of another width', async () => {
  const browser = await puppeteer.launch();
  try {
    const page = await browser.newPage();
    const target = await solidPng(page, 40, 30, [200, 0, 0]);
    const bar = await solidPng(page, 50, 30, [0, 0, 200]);
    await assert.rejects(() => pasteStatusBar(target, bar, 10), /width/);
  } finally {
    await browser.close();
  }
});
