import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { FPS, frameTimes, openScene, renderFrames, encodeVideo, verifyVideo, verifyStill, renderStill } from '../header.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

let browser;
let tmp;
test.before(async () => {
  browser = await puppeteer.launch({ args: ['--force-device-scale-factor=1'] });
  tmp = await mkdtemp(path.join(os.tmpdir(), 'cc-header-test-'));
});
test.after(async () => {
  await browser?.close();
  await rm(tmp, { recursive: true, force: true });
});

// PNG stores width/height big-endian at fixed IHDR offsets. (Local copy: importing render.test.mjs would
// register and re-run its tests here.)
function pngSize(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// Builds a test file with ffmpeg from a lavfi source.
function ffmpeg(args) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
}

test('frameTimes gives 720 frames ending one frame before the loop', () => {
  const times = frameTimes(60, 12);
  assert.equal(times.length, 720);
  assert.equal(times[0], 0);
  assert.equal(times[719], 719 / 60);
});

test('render FPS matches the scene FPS and is 60', async () => {
  assert.equal(FPS, 60);
  const page = await openScene(browser, { mode: 'video' });
  try {
    assert.equal(await page.evaluate(() => window.HEADER.FPS), FPS);
  } finally {
    await page.close();
  }
});

test('openScene waits for Inter', async () => {
  const page = await openScene(browser, { mode: 'video' });
  try {
    assert.equal(await page.evaluate(() => document.fonts.check('800 132px Inter')), true);
  } finally {
    await page.close();
  }
});

test('a throwing scene fails the render', async () => {
  const page = await openScene(browser, { mode: 'video', template: path.join(here, 'fixtures', 'header-throws.html') });
  try {
    await assert.rejects(renderFrames(page, path.join(tmp, 'throws'), [0]), /threw/);
  } finally {
    await page.close();
  }
});

test('frames are exact size', async () => {
  const page = await openScene(browser, { mode: 'video' });
  const dir = path.join(tmp, 'frames');
  try {
    await renderFrames(page, dir, [0, 6.5]);
  } finally {
    await page.close();
  }
  for (const f of ['frame-00000.png', 'frame-00001.png']) {
    assert.deepEqual(pngSize(await readFile(path.join(dir, f))), { width: 3840, height: 1646 });
  }
});

test('missing ffmpeg is named', async () => {
  const before = process.env.FFMPEG;
  process.env.FFMPEG = 'C:/nope/ffmpeg.exe';
  try {
    await assert.rejects(encodeVideo(path.join(tmp, 'frames'), path.join(tmp, 'x.mp4'), 30), (err) => {
      assert.match(err.message, /ffmpeg/);
      assert.match(err.message, /FFMPEG/);
      return true;
    });
  } finally {
    if (before === undefined) delete process.env.FFMPEG; else process.env.FFMPEG = before;
  }
});

test('verifyVideo accepts a correct file and names a wrong one', async () => {
  const enc = ['-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast'];
  const good = path.join(tmp, 'good.mp4');
  const short = path.join(tmp, 'short.mp4');
  const loud = path.join(tmp, 'loud.mp4');
  const slow = path.join(tmp, 'slow.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=3840x1646:r=60', '-t', '12', ...enc, good]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=3840x1646:r=60', '-t', '11', ...enc, short]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=3840x1646:r=60', '-f', 'lavfi', '-i', 'anullsrc', '-t', '12', ...enc, '-c:a', 'aac', loud]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=3840x1646:r=30', '-t', '12', ...enc, slow]);
  assert.deepEqual(await verifyVideo(good), []);
  assert.ok((await verifyVideo(slow)).some((p) => /frame rate/.test(p)));
  assert.ok((await verifyVideo(short)).some((p) => /duration/.test(p)));
  assert.ok((await verifyVideo(loud)).some((p) => /audio/.test(p)));
});

test('verifyVideo names a level too low for 60 fps at this size', async () => {
  const low = path.join(tmp, 'level51.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=3840x1646:r=60', '-t', '12', '-c:v', 'libx264', '-profile:v', 'high',
    '-level:v', '5.1', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', low]);
  assert.ok((await verifyVideo(low)).some((p) => /level/.test(p)));
});

test('encodeVideo converts with the BT.709 matrix it tags', async () => {
  const frames = path.join(tmp, 'red-frames');
  const out = path.join(tmp, 'red.mp4');
  await mkdir(frames, { recursive: true });
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x8E2A35:s=3840x1646', '-frames:v', '1', '-pix_fmt', 'rgb24',
    path.join(frames, 'frame-00000.png')]);
  await encodeVideo(frames, out, 60);
  const y = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', out, '-frames:v', '1', '-vf', 'crop=16:16:0:0', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'])[0];
  // #8E2A35 in BT.709 limited range is Y 71; BT.601 would give 79.
  assert.ok(Math.abs(y - 71) <= 2, `Y ${y}`);
});

test('verifyStill rejects alpha', async () => {
  const rgba = path.join(tmp, 'rgba.png');
  const rgb = path.join(tmp, 'rgb.png');
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=3840x1646', '-frames:v', '1', '-pix_fmt', 'rgba', rgba]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=3840x1646', '-frames:v', '1', '-pix_fmt', 'rgb24', rgb]);
  assert.ok((await verifyStill(rgba)).some((p) => /alpha/.test(p)));
  assert.deepEqual(await verifyStill(rgb), []);
});

test('renderStill writes an opaque exact-size PNG', async () => {
  const out = path.join(tmp, 'still', 'header.png');
  await renderStill(browser, out);
  assert.deepEqual(await verifyStill(out), []);
});
