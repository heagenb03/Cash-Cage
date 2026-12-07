// Renders the App Store product page header: a 12 s seamless-loop video and a still PNG, both 3840x1646,
// from templates/header-scene.html. Spec: docs/superpowers/specs/2026-12-07-item-e3-header-art-round2-design.md.
// Usage: node header.mjs [--video] [--still] [--keep-frames]   (default: both)
import puppeteer from 'puppeteer';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const HEADER_SIZE = { width: 3840, height: 1646 };
export const FPS = 60; // must equal HEADER.FPS in the scene (its shutter smear is sized per frame)
export const LOOP_S = 12;
export const OUT_DIR = path.join(here, 'dist', 'header');
const TEMPLATE = path.join(here, 'templates', 'header-scene.html');

/** Frame times for one loop: fps * loopS frames, the last one frame before the loop point. */
export function frameTimes(fps, loopS) {
  return Array.from({ length: Math.round(fps * loopS) }, (_, i) => i / fps);
}

/** Opens the scene at exact size with Inter loaded; any page error makes later render calls throw. */
export async function openScene(browser, { mode, template = TEMPLATE }) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err));
  page.sceneErrors = errors;
  await page.setViewport({ ...HEADER_SIZE, deviceScaleFactor: 1 });
  await page.goto(`${pathToFileURL(template).href}?mode=${mode}`, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  const inter = await page.evaluate(() => document.fonts.check('800 132px Inter'));
  if (!inter) {
    await page.close();
    throw new Error(`Inter 800 did not load for ${template}`);
  }
  return page;
}

function throwIfSceneErrors(page, where) {
  if (page.sceneErrors?.length) throw new Error(`Scene threw ${where}: ${page.sceneErrors[0].message}`);
}

/** Draws HEADER.drawFrame(t) (or drawStill when t is null) and screenshots the page. */
async function capture(page, t, outPath) {
  throwIfSceneErrors(page, 'before capture');
  try {
    await page.evaluate((tt) => (tt === null ? window.HEADER.drawStill() : window.HEADER.drawFrame(tt)), t);
  } catch (err) {
    throw new Error(`Scene threw at t=${t}: ${err.message}`);
  }
  throwIfSceneErrors(page, `at t=${t}`);
  await page.screenshot({ path: outPath });
}

function pngSizeOf(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** Writes frame-00000.png ... for the given times; fails if the first frame is not 3840x1646. */
export async function renderFrames(page, dir, times) {
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < times.length; i++) {
    const file = path.join(dir, `frame-${String(i).padStart(5, '0')}.png`);
    await capture(page, times[i], file);
    if (i === 0) {
      const size = pngSizeOf(await readFile(file));
      if (size.width !== HEADER_SIZE.width || size.height !== HEADER_SIZE.height) {
        throw new Error(`Frame is ${size.width}x${size.height}, expected 3840x1646 (display scaling?)`);
      }
    }
    if (i % 30 === 29) process.stdout.write(`  ${i + 1}/${times.length} frames\n`);
  }
}

export function ffmpegPath() {
  return process.env.FFMPEG || 'ffmpeg';
}

function ffprobePath() {
  const ff = ffmpegPath();
  return ff === 'ffmpeg' ? 'ffprobe' : path.join(path.dirname(ff), path.basename(ff).replace(/ffmpeg/i, 'ffprobe'));
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    const child = spawn(cmd, args);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      if (e.code === 'ENOENT') {
        reject(new Error(`${path.basename(cmd)} not found at "${cmd}". Install ffmpeg or set the FFMPEG env var to ffmpeg's path.`));
      } else reject(e);
    });
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.slice(-2000)}`))));
  });
}

/** Encodes frame-%05d.png in framesDir into an H.264 .mp4 (Apple header spec, no audio). */
export async function encodeVideo(framesDir, outPath, fps) {
  await mkdir(path.dirname(outPath), { recursive: true });
  await run(ffmpegPath(), [
    '-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(framesDir, 'frame-%05d.png'),
    // Level 5.2: 3840x1646 at 60 fps is 1,483,200 macroblocks/s, over 5.1's 983,040. The scale filter converts with
    // the BT.709 matrix the file is tagged with (swscale's default is BT.601).
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
    '-c:v', 'libx264', '-profile:v', 'high', '-level:v', '5.2', '-pix_fmt', 'yuv420p', '-crf', '16', '-preset', 'slow',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-movflags', '+faststart', '-an', outPath,
  ]);
}

/** Problems with a header video; empty when it meets the spec. */
export async function verifyVideo(file) {
  const json = JSON.parse(await run(ffprobePath(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
  const problems = [];
  const video = json.streams.filter((s) => s.codec_type === 'video');
  if (video.length !== 1) problems.push(`expected 1 video stream, found ${video.length}`);
  const v = video[0] ?? {};
  if (v.width !== 3840 || v.height !== 1646) problems.push(`size ${v.width}x${v.height}, expected 3840x1646`);
  if (v.codec_name !== 'h264') problems.push(`codec ${v.codec_name}, expected h264`);
  if (!(v.level >= 52)) problems.push(`H.264 level ${v.level}, expected 52 or higher for 3840x1646 at ${FPS} fps`);
  if (v.r_frame_rate !== `${FPS}/1`) problems.push(`frame rate ${v.r_frame_rate}, expected ${FPS}/1`);
  const duration = Number(json.format?.duration);
  if (!(Math.abs(duration - LOOP_S) <= 0.05)) problems.push(`duration ${duration}s, expected ${LOOP_S}s`);
  if (json.streams.some((s) => s.codec_type === 'audio')) problems.push('has an audio stream, expected none');
  return problems;
}

/** Problems with the header still; empty when it is a 3840x1646 PNG without alpha. */
export async function verifyStill(file) {
  const buf = await readFile(file);
  const problems = [];
  const size = pngSizeOf(buf);
  if (size.width !== 3840 || size.height !== 1646) problems.push(`size ${size.width}x${size.height}, expected 3840x1646`);
  const colorType = buf[25];
  if (colorType !== 2) problems.push(`PNG colour type ${colorType} has alpha or is not RGB; expected 2 (RGB, no alpha)`);
  return problems;
}

/** Renders the video to outPath; frames live in a temp dir, removed after a good encode unless keepFrames. */
export async function renderVideo(browser, outPath, { keepFrames = false } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-header-'));
  const page = await openScene(browser, { mode: 'video' });
  try {
    await renderFrames(page, dir, frameTimes(FPS, LOOP_S));
  } finally {
    await page.close();
  }
  await encodeVideo(dir, outPath, FPS);
  if (keepFrames) console.log(`frames kept in ${dir}`);
  else await rm(dir, { recursive: true, force: true });
}

/** Renders the still (rest scene, hand-placed chips) and drops the alpha channel with ffmpeg. */
export async function renderStill(browser, outPath) {
  await mkdir(path.dirname(outPath), { recursive: true });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-header-still-'));
  const raw = path.join(dir, 'still-rgba.png');
  const page = await openScene(browser, { mode: 'still' });
  try {
    await capture(page, null, raw);
  } finally {
    await page.close();
  }
  try {
    await run(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', raw, '-pix_fmt', 'rgb24', outPath]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const both = !argv.includes('--video') && !argv.includes('--still');
  const browser = await puppeteer.launch({ args: ['--force-device-scale-factor=1'] });
  const problems = [];
  try {
    if (both || argv.includes('--video')) {
      const out = path.join(OUT_DIR, 'header.mp4');
      await renderVideo(browser, out, { keepFrames: argv.includes('--keep-frames') });
      problems.push(...(await verifyVideo(out)).map((p) => `header.mp4: ${p}`));
      console.log(`rendered ${out}`);
    }
    if (both || argv.includes('--still')) {
      const out = path.join(OUT_DIR, 'header.png');
      await renderStill(browser, out);
      problems.push(...(await verifyStill(out)).map((p) => `header.png: ${p}`));
      console.log(`rendered ${out}`);
    }
  } finally {
    await browser.close();
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
}
