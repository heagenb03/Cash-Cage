import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { STRIP_SHOTS, STRIP_SIZE, renderStrip } from '../share-strip.mjs';

// Own temp dir: render.test.mjs runs in parallel and deletes test/out/.
const OUT = await mkdtemp(path.join(os.tmpdir(), 'share-strip-'));

// RIFF....WEBP, then one chunk: 'VP8 ' (lossy), 'VP8L' (lossless) or 'VP8X' (extended).
function webpSize(buf) {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') {
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8X') {
    return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
  }
  throw new Error(`unknown WebP chunk ${chunk}`);
}

let written = [];

test('renders four strip images at 400x616', async () => {
  const browser = await puppeteer.launch();
  try {
    written = await renderStrip(browser, OUT);
  } finally {
    await browser.close();
  }
  assert.equal(written.length, 4);
  assert.deepEqual(STRIP_SIZE, { width: 400, height: 616 });
  for (const p of written) {
    assert.deepEqual(webpSize(await readFile(p)), { width: 400, height: 616 }, p);
  }
});

test.after(() => rm(OUT, { recursive: true, force: true }));

test('each strip image is under 60 KB', async () => {
  assert.equal(written.length, 4, 'render test must run first');
  for (const p of written) {
    const { size } = await stat(p);
    assert.ok(size < 60 * 1024, `${path.basename(p)} is ${size} bytes`);
  }
});

test('strip shots are in page order', () => {
  assert.deepEqual(
    STRIP_SHOTS.map((s) => s.out),
    ['share-pay.webp', 'who-pays.webp', 'stats.webp', 'settle-modes.webp'],
  );
  assert.deepEqual(
    STRIP_SHOTS.map((s) => s.src),
    ['slide-3.png', 'slide-1.png', 'slide-2.png', 'slide-5.png'],
  );
  for (const s of STRIP_SHOTS) assert.match(s.alt, /^[A-Z][^_]*: [a-z]/, s.out);
});
