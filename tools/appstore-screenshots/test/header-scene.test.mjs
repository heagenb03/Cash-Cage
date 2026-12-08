import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(here, '..', 'templates', 'header-scene.html');
const LAUNCH_TS = path.join(here, '..', '..', '..', 'frontend', 'utils', 'launchAnimation.ts');

let browser;
test.before(async () => {
  browser = await puppeteer.launch({ args: ['--force-device-scale-factor=1'] });
});
test.after(async () => {
  await browser?.close();
});

async function open(mode = 'video', errors = []) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e));
  await page.setViewport({ width: 3840, height: 1646, deviceScaleFactor: 1 });
  await page.goto(`${pathToFileURL(TEMPLATE).href}?mode=${mode}`, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

// Returns the canvas pixels for time t as a Node Buffer.
async function pixelsAt(page, t) {
  const arr = await page.evaluate((tt) => {
    window.HEADER.drawFrame(tt);
    return Array.from(window.HEADER.canvasPixels());
  }, t);
  return Buffer.from(arr);
}

function parseLaunchAnimation(src) {
  const str = (name) => src.match(new RegExp(`export const ${name} =\\s*'([^']+)'`))[1];
  const bars = [...src.matchAll(/\{ key: '\w+', x: ([\d.]+), y: ([\d.]+), w: ([\d.]+), h: ([\d.]+)/g)].map((m) => ({
    x: +m[1], y: +m[2], w: +m[3], h: +m[4],
  }));
  const stopsBlock = src.match(/stops: \[([\s\S]*?)\] as/)[1];
  const stops = [...stopsBlock.matchAll(/\[([\d.]+), '(#[0-9A-Fa-f]{6})'\]/g)].map((m) => [+m[1], m[2]]);
  const shade = +src.match(/export const BAR_SHADE_MAX = ([\d.]+)/)[1];
  return { HOLE_PATH: str('HOLE_PATH'), RIM_PATH: str('RIM_PATH'), BARS: bars, RIM_STOPS: stops, BAR_SHADE_MAX: shade };
}

test('geometry matches frontend/utils/launchAnimation.ts', async () => {
  const want = parseLaunchAnimation(await readFile(LAUNCH_TS, 'utf8'));
  assert.equal(want.BARS.length, 3);
  const page = await open();
  try {
    const got = await page.evaluate(() => window.HEADER.GEOMETRY);
    assert.equal(got.HOLE_PATH, want.HOLE_PATH);
    assert.equal(got.RIM_PATH, want.RIM_PATH);
    assert.deepEqual(got.BARS, want.BARS);
    assert.deepEqual(got.RIM_STOPS, want.RIM_STOPS);
    assert.equal(got.BAR_SHADE_MAX, want.BAR_SHADE_MAX);
  } finally {
    await page.close();
  }
});

test('same t draws identical pixels', async () => {
  const page = await open();
  try {
    const a = createHash('sha256').update(await pixelsAt(page, 5.3)).digest('hex');
    const b = createHash('sha256').update(await pixelsAt(page, 5.3)).digest('hex');
    assert.equal(a, b);
  } finally {
    await page.close();
  }
});

test('loop seam is invisible', async () => {
  const page = await open();
  try {
    const a = await pixelsAt(page, 0);
    // 10 µs before the loop: what remains is chips still moving (the count shrinks with the gap: 1595 px at 100 µs,
    // 287 px at 10 µs), not a jump.
    const b = await pixelsAt(page, 11.99999);
    assert.equal(a.length, 3840 * 1646 * 4);
    let changed = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i] - b[i]) > 8 || Math.abs(a[i + 1] - b[i + 1]) > 8 ||
          Math.abs(a[i + 2] - b[i + 2]) > 8 || Math.abs(a[i + 3] - b[i + 3]) > 8) changed++;
    }
    assert.ok(changed < 1000, `${changed} pixels differ at the seam`);
  } finally {
    await page.close();
  }
});

test('wordmark sits inside the safe area', async () => {
  const page = await open();
  try {
    const { box, safe } = await page.evaluate(() => ({ box: window.HEADER.wordmarkBox(), safe: window.HEADER.SAFE }));
    assert.ok(box.w > 0 && box.h > 0);
    assert.ok(box.x >= safe.x && box.y >= safe.y, JSON.stringify(box));
    assert.ok(box.x + box.w <= safe.x + safe.w && box.y + box.h <= safe.y + safe.h, JSON.stringify(box));
  } finally {
    await page.close();
  }
});

test('no page errors in either mode', async () => {
  const errors = [];
  const video = await open('video', errors);
  await video.evaluate(() => { window.HEADER.drawFrame(0); window.HEADER.drawFrame(9.5); });
  await video.close();
  const still = await open('still', errors);
  await still.evaluate(() => window.HEADER.drawStill());
  await still.close();
  assert.deepEqual(errors.map((e) => e.message), []);
});

test('still chips stay clear of the wordmark', async () => {
  const page = await open('still');
  try {
    const { boxes, word } = await page.evaluate(() => ({ boxes: window.HEADER.stillChipBoxes(), word: window.HEADER.wordmarkBox() }));
    assert.ok(boxes.length >= 10 && boxes.length <= 14, `${boxes.length} still chips`);
    const hits = boxes.filter((b) => b.x < word.x + word.w && b.x + b.w > word.x && b.y < word.y + word.h && b.y + b.h > word.y);
    assert.deepEqual(hits, [], 'chips overlapping the wordmark');
  } finally {
    await page.close();
  }
});

// Alpha bounding box of the main canvas (pixels with alpha > 0).
async function alphaBox(page) {
  const px = await page.evaluate(() => Array.from(window.HEADER.canvasPixels()));
  let top = Infinity, bottom = -1, left = Infinity, right = -1;
  for (let i = 3; i < px.length; i += 4) {
    if (px[i] === 0) continue;
    const p = (i - 3) / 4, x = p % 3840, y = Math.floor(p / 3840);
    if (y < top) top = y; if (y > bottom) bottom = y; if (x < left) left = x; if (x > right) right = x;
  }
  return { top, bottom, left, right };
}

test('edge-on chip does not jump when tilt changes sign', async () => {
  const page = await open();
  try {
    const box = async (tilt) => {
      await page.evaluate((tl) => {
        window.HEADER.chips.clear();
        window.HEADER.chips.drawChipState({ x: 1920, y: 823, r: 100, color: '#8E2A35', rot: 0, tilt: tl, d: 1, a: 1 }, { centred: true });
      }, tilt);
      return alphaBox(page);
    };
    const a = await box(0.001), b = await box(-0.001);
    assert.ok(Math.abs(a.top - b.top) < 2 && Math.abs(a.bottom - b.bottom) < 2, JSON.stringify({ a, b }));
  } finally {
    await page.close();
  }
});

// Raw canvas bytes depend on Chrome's rasteriser (GPU vs software vs SwiftShader give different hashes),
// so this pin runs in its own software-rendered browser. A GPU-dependent pin broke once already (bug-689).
test('still is pixel-identical to the approved render', async () => {
  const swBrowser = await puppeteer.launch({ args: ['--force-device-scale-factor=1', '--disable-gpu'] });
  try {
    const page = await swBrowser.newPage();
    await page.setViewport({ width: 3840, height: 1646, deviceScaleFactor: 1 });
    await page.goto(`${pathToFileURL(TEMPLATE).href}?mode=still`, { waitUntil: 'networkidle0' });
    await page.evaluate(() => document.fonts.ready);
    const px = Buffer.from(await page.evaluate(() => { window.HEADER.drawStill(); return Array.from(window.HEADER.canvasPixels()); }));
    assert.equal(createHash('sha256').update(px).digest('hex'), 'e6508819bc7e098fb2ebf7c7450193a0c26cb3d3c73ad019a3c75fcf445acd2e');
  } finally {
    await swBrowser.close();
  }
});

const CHIP = { x: 1700, y: 823, r: 100, color: '#245448', rot: 0.4, tilt: 0.6, d: 1, a: 0.75 };

// Alpha stats of the main canvas: max, sum, and the alpha bounding box.
async function alphaStats(page) {
  const px = await page.evaluate(() => Array.from(window.HEADER.canvasPixels()));
  let max = 0, sum = 0;
  for (let i = 3; i < px.length; i += 4) { sum += px[i]; if (px[i] > max) max = px[i]; }
  return { max, sum, box: await alphaBox(page) };
}

test('smearCount: under 6 px one copy, else copies at most 6 px apart, capped at 24', async () => {
  const page = await open();
  try {
    const n = await page.evaluate(() => [0, 5, 6, 7, 60, 1e6].map((tr) => window.HEADER.chips.smearCount(tr)));
    assert.deepEqual(n, [1, 1, 2, 3, 11, 24]);
    assert.equal(await page.evaluate(() => window.HEADER.FPS), 60);
  } finally {
    await page.close();
  }
});

test('a one-sample smear draws the same pixels as the chip', async () => {
  const page = await open();
  try {
    const hash = async (fn) => createHash('sha256').update(Buffer.from(await page.evaluate((f, s) => {
      window.HEADER.chips.clear();
      if (f === 'chip') window.HEADER.chips.drawChipState(s, { centred: true }); else window.HEADER.chips.drawSmear([s]);
      return Array.from(window.HEADER.canvasPixels());
    }, fn, CHIP))).digest('hex');
    assert.equal(await hash('smear'), await hash('chip'));
  } finally {
    await page.close();
  }
});

test('a smear never stacks brighter and conserves coverage', async () => {
  const page = await open();
  try {
    await page.evaluate((s) => { window.HEADER.chips.clear(); window.HEADER.chips.drawChipState(s, { centred: true }); }, CHIP);
    const one = await alphaStats(page);
    await page.evaluate((s) => {
      window.HEADER.chips.clear();
      window.HEADER.chips.drawSmear(Array.from({ length: 8 }, (_, i) => ({ ...s, x: s.x + (i / 7) * 300 })));
    }, CHIP);
    const smear = await alphaStats(page);
    assert.ok(smear.max <= one.max + 2, `max ${smear.max} vs ${one.max}`);
    assert.ok(Math.abs(smear.sum - one.sum) / one.sum < 0.03, `sum ${smear.sum} vs ${one.sum}`);
    const w1 = one.box.right - one.box.left, w8 = smear.box.right - smear.box.left;
    assert.ok(w8 >= w1 + 280, `width ${w8} vs ${w1}`);
  } finally {
    await page.close();
  }
});

test('no page errors across the whole loop', async () => {
  const errors = [];
  const page = await open('video', errors);
  try {
    await page.evaluate(() => {
      const ts = Array.from({ length: 48 }, (_, i) => i * 0.25).concat([7.6, 11.6]);
      for (const t of ts) window.HEADER.drawFrame(t);
    });
    assert.deepEqual(errors.map((e) => e.message), []);
  } finally {
    await page.close();
  }
});

test('a smear with a missing sample keeps the 1/n weight (the chip fades)', async () => {
  const page = await open();
  try {
    await page.evaluate((s) => { window.HEADER.chips.clear(); window.HEADER.chips.drawChipState(s, { centred: true }); }, CHIP);
    const one = await alphaStats(page);
    await page.evaluate((s) => {
      window.HEADER.chips.clear();
      window.HEADER.chips.drawSmear([s, null, { ...s, x: s.x + 300 }]);
    }, CHIP);
    const smear = await alphaStats(page);
    assert.ok(Math.abs(smear.sum / one.sum - 2 / 3) < 0.03, `ratio ${smear.sum / one.sum}`);
  } finally {
    await page.close();
  }
});

// On-screen chip smears over the zoom, as [{ n, gap }] (gap = largest step between neighbouring present samples).
async function zoomSmears(page) {
  return page.evaluate(() => {
    const out = [];
    for (let f = Math.ceil(7.6 * 60); f < 11.6 * 60; f++) {
      for (const c of window.HEADER.chips.chipSmears(f / 60)) {
        const s0 = c.samples.find(Boolean);
        if (!s0 || s0.x < 0 || s0.x > 3840 || s0.y < 0 || s0.y > 1646) continue;
        const p = c.samples.filter(Boolean);
        let gap = 0;
        for (let i = 1; i < p.length; i++) gap = Math.max(gap, Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
        out.push({ n: c.samples.length, gap });
      }
    }
    return out;
  });
}

test('fast on-screen zoom chips streak: smeared, copies at most ~6 px apart', async () => {
  const page = await open();
  try {
    const all = await zoomSmears(page);
    const smeared = all.filter((c) => c.n > 1);
    assert.ok(smeared.length >= 100, `${smeared.length} smeared on-screen chip-frames`);
    const loose = smeared.filter((c) => c.n < 24 && c.gap > 6.5);
    assert.deepEqual(loose, []);
  } finally {
    await page.close();
  }
});

test('shutter samples at frame 0 match the loop end (t = 12)', async () => {
  const page = await open();
  try {
    const pts = (t) => page.evaluate((tt) => window.HEADER.chips.chipSmears(tt)
      .map((c) => c.samples.map((s) => (s ? [s.x, s.y, s.r] : null)))
      .sort((a, b) => (a.find(Boolean)?.[0] ?? 0) - (b.find(Boolean)?.[0] ?? 0)), t);
    const a = await pts(0), b = await pts(12);
    assert.equal(a.length, b.length);
    a.forEach((sa, i) => {
      assert.equal(sa.length, b[i].length);
      sa.forEach((p, j) => {
        const q = b[i][j];
        assert.equal(p === null, q === null);
        if (p) p.forEach((v, k) => assert.ok(Math.abs(v - q[k]) < 1e-6, `chip ${i} sample ${j}: ${p} vs ${q}`));
      });
    });
  } finally {
    await page.close();
  }
});
