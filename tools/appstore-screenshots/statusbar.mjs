// Pastes a clean status bar (the top `rows` pixel rows of a bar-source capture) over store captures, the
// way the 2.1.0 captures were tidied. Canvas drawImage + toDataURL keeps every other pixel exact (an
// element screenshot would re-raster the image).
//   node statusbar.mjs <bar-source.png> <rows> <file.png>...   (overwrites each file in place)
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

export async function pasteStatusBar(targetPng, barSourcePng, rows, browser) {
  const own = !browser;
  const b = browser ?? (await puppeteer.launch());
  try {
    const page = await b.newPage();
    const result = await page.evaluate(
      async ({ target, bar, rows }) => {
        const load = async (b64) => {
          const img = new Image();
          img.src = `data:image/png;base64,${b64}`;
          await img.decode();
          return img;
        };
        const [t, s] = await Promise.all([load(target), load(bar)]);
        if (t.width !== s.width) return { error: `bar source width ${s.width} differs from capture width ${t.width}` };
        const c = document.createElement('canvas');
        c.width = t.width;
        c.height = t.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(t, 0, 0);
        ctx.clearRect(0, 0, t.width, rows);
        ctx.drawImage(s, 0, 0, s.width, rows, 0, 0, s.width, rows);
        return { png: c.toDataURL('image/png').split(',')[1] };
      },
      { target: targetPng.toString('base64'), bar: barSourcePng.toString('base64'), rows },
    );
    await page.close();
    if (result.error) throw new Error(result.error);
    return Buffer.from(result.png, 'base64');
  } finally {
    if (own) await b.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [barPath, rowsArg, ...files] = process.argv.slice(2);
  const rows = Number(rowsArg);
  if (!barPath || !Number.isInteger(rows) || rows <= 0 || files.length === 0) {
    console.error('usage: node statusbar.mjs <bar-source.png> <rows> <file.png>...');
    process.exit(2);
  }
  const bar = await readFile(barPath);
  const browser = await puppeteer.launch();
  try {
    for (const f of files) {
      await writeFile(f, await pasteStatusBar(await readFile(f), bar, rows, browser));
      console.log(`status bar pasted: ${f}`);
    }
  } finally {
    await browser.close();
  }
}
