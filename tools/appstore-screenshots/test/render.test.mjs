import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer';
import { renderSlide } from '../render.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

// PNG stores width/height big-endian at fixed IHDR offsets.
export function pngSize(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('renderSlide produces an exact-size PNG with injected data', async () => {
  const out = path.join(here, 'out', 'minimal.png');
  await rm(path.dirname(out), { recursive: true, force: true });
  const browser = await puppeteer.launch();
  try {
    await renderSlide(browser, {
      template: path.join(here, 'fixtures', 'minimal.html'),
      data: { headline: 'HELLO-TOKEN' },
      width: 1290,
      height: 2796,
      outPath: out,
    });
  } finally {
    await browser.close();
  }
  const buf = await readFile(out);
  assert.deepEqual(pngSize(buf), { width: 1290, height: 2796 });
});

// NOTE: this exercises the render ENGINE at two sizes (incl. iPad dims) on purpose —
// it proves the template renders at any viewport. Product scope is iPhone-only (see
// DEVICES in slides.config.mjs); this test does not read DEVICES and is not product scope.
// Reproduces the reviewer's defect: a template whose inline script throws
// (e.g. slide 3's `reactions: { count: 3 }` missing `emoji`, which broke
// `SLIDE.reactions.emoji.join` and silently killed the Delivered receipt
// and every reply) still screenshotted at the exact viewport size, because
// PNG dimensions come from the viewport, not the content. renderSlide must
// surface the page error by rejecting instead of resolving with a
// half-rendered PNG.
test('renderSlide rejects when the template throws', async () => {
  const out = path.join(here, 'out', 'throws.png');
  await rm(path.dirname(out), { recursive: true, force: true });
  const browser = await puppeteer.launch();
  try {
    await assert.rejects(
      renderSlide(browser, {
        template: path.join(here, 'fixtures', 'throws.html'),
        data: { headline: 'HELLO-TOKEN' },
        width: 1290,
        height: 2796,
        outPath: out,
      }),
      /threw during render.*boom/,
    );
  } finally {
    await browser.close();
  }
});

test('device-slide renders at iPhone and iPad sizes', async () => {
  const browser = await puppeteer.launch();
  try {
    // Bootstrap a placeholder capture with Puppeteer itself (no image deps).
    const cap = path.join(here, 'fixtures', 'placeholder-capture.png');
    const p = await browser.newPage();
    await p.setViewport({ width: 1179, height: 2556 });
    await p.setContent('<body style="margin:0;background:#111;color:#B072BB;font:60px sans-serif">CAPTURE</body>');
    await p.screenshot({ path: cap });
    await p.close();

    for (const [w, h, device] of [[1290, 2796, 'iphone'], [2064, 2752, 'ipad']]) {
      const out = path.join(here, 'out', `device-${device}.png`);
      await renderSlide(browser, {
        template: path.join(here, '..', 'templates', 'device-slide.html'),
        data: {
          kicker: 'Settle Up',
          headline: ['Who Pays Who', 'And How'],
          capture: '../test/fixtures/placeholder-capture.png',
          device, tilt: true,
          cards: [{ x: 0, y: 0, w: 1179, h: 400, left: 60, top: 1400, scale: 0.9 }],
        },
        width: w, height: h, outPath: out,
      });
      const buf = await readFile(out);
      assert.deepEqual(pngSize(buf), { width: w, height: h });
    }
  } finally {
    await browser.close();
  }
});

test('full config renders 6 slides at correct sizes (placeholder captures)', async () => {
  const { DEVICES, SLIDES } = await import('../slides.config.mjs');
  assert.equal(SLIDES.length, 6);
  const browser = await puppeteer.launch();
  try {
    const cap = path.join(here, 'fixtures', 'placeholder-capture.png');
    for (const [deviceId, device] of Object.entries(DEVICES)) {
      for (const slide of SLIDES) {
        const out = path.join(here, 'out', device.dir, `slide-${slide.n}.png`);
        await renderSlide(browser, {
          template: path.join(here, '..', 'templates', slide.template),
          // capture LAST so the placeholder wins over perDevice's real (absent) paths
          data: { ...slide, device: deviceId, ...(slide.perDevice?.[deviceId] ?? {}), capture: '../test/fixtures/placeholder-capture.png' },
          width: device.width, height: device.height, outPath: out,
        });
        const buf = await readFile(out);
        assert.deepEqual(pngSize(buf), { width: device.width, height: device.height });
      }
    }
  } finally {
    await browser.close();
  }
});

test('no slide copy contains an em-dash', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  for (const slide of SLIDES) {
    const copy = [
      slide.kicker,
      ...(slide.headline ?? []),
      slide.shareText ?? '',
      slide.chat?.title ?? '',
      slide.timestamp ?? '',
      slide.preface ? `${slide.preface.from} ${slide.preface.text}` : '',
      ...(slide.replies ?? []).flatMap((r) => [r.from, r.text]),
      slide.linkPreview?.title ?? '',
      slide.linkPreview?.description ?? '',
    ].join(' ');
    assert.ok(!copy.includes('—'), `slide ${slide.n} contains an em-dash: ${copy}`);
  }
});

test('preface message is rail-agnostic and em-dash free', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  // Same reasoning as the reply contract: the preface renders directly above
  // the share text, so naming a rail there can contradict it.
  const RAILS = /venmo|zelle|paypal|cash ?app|apple pay/i;
  // The 2.1.0 slide 3 has no preface (the phone covers the lower chat); the
  // contract still binds any preface a slide adds.
  const prefaces = SLIDES.filter((s) => s.preface).map((s) => s.preface);
  for (const p of prefaces) {
    assert.ok(!RAILS.test(p.text), `preface names a payment rail: "${p.text}"`);
    assert.ok(!`${p.from} ${p.text}`.includes('—'), `preface contains an em-dash: "${p.text}"`);
  }
});

test('preface and timestamp are optional in the template', async () => {
  const html = await readFile(path.join(here, '..', 'templates', 'chat-slide.html'), 'utf8');
  // Guarded, because the 'chat-slide renders at iPhone size' test builds slide
  // data without either field.
  assert.ok(html.includes('if (SLIDE.preface)'), 'preface rendering must be guarded');
  assert.ok(html.includes('if (SLIDE.timestamp)'), 'timestamp rendering must be guarded');
});

test('every device slide declares a layout with a matching CSS block', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');
  const deviceSlides = SLIDES.filter((s) => s.template === 'device-slide.html');
  assert.ok(deviceSlides.length > 0, 'expected at least one device slide');
  for (const slide of deviceSlides) {
    assert.ok(slide.layout, `slide ${slide.n} is missing a layout`);
    assert.ok(
      css.includes(`body.layout-${slide.layout}`),
      `slide ${slide.n} uses layout "${slide.layout}" but base.css has no body.layout-${slide.layout} rule`,
    );
  }
});

test('device layout geometry is driven by custom properties, not hardcoded per slide', async () => {
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');
  assert.ok(css.includes('var(--device-width'), 'base.css must size .device from --device-width');
  assert.ok(css.includes('var(--device-y'), 'base.css must position .device from --device-y');
});

test('chat-slide renders at iPhone size', async () => {
  const out = path.join(here, 'out', 'chat-iphone.png');
  const browser = await puppeteer.launch();
  try {
    await renderSlide(browser, {
      template: path.join(here, '..', 'templates', 'chat-slide.html'),
      data: {
        device: 'iphone',
        kicker: 'Share It',
        headline: ['Get Paid In', 'The Group Chat'],
        shareText:
          'Friday Night Poker\n\nTotal Pot: $2,100.00\n\nSettlements:\n' +
          '• Doyle (Venmo @doylethewhale): $400.00 from Daniel\n' +
          '• Phil (Zelle (123)456-7890): $220.00 from Wolfgang',
        chat: { title: 'Friday Night Poker', members: ['D', 'M', 'P', 'W'], count: 6 },
        replies: [
          { from: 'Daniel', text: 'sent' },
          { from: 'Wolfgang', text: 'paid Maria + Phil' },
        ],
      },
      width: 1290,
      height: 2796,
      outPath: out,
    });
  } finally {
    await browser.close();
  }
  const buf = await readFile(out);
  assert.deepEqual(pngSize(buf), { width: 1290, height: 2796 });
});

test('chat-slide renders every SLIDE field it is given', async () => {
  // Rendered-DOM assertions, not a source search: the old version of this test
  // checked that chat-slide.html CONTAINED each `SLIDE.x` reference, so deleting
  // `avatars.appendChild(el)` made every avatar vanish with the test still green.
  // Each field carries a unique marker so a hit cannot come from another field.
  const data = {
    device: 'iphone',
    kicker: 'KICKER-MARK',
    headline: ['HEAD-MARK-1', 'HEAD-MARK-2'],
    sentStyle: 'accent',
    shareText: 'SHARE-MARK (HANDLE-MARK)',
    chat: { title: 'TITLE-MARK', members: ['M1', 'M2', 'M3'], count: 7 },
    preface: { from: 'PREFACE-FROM', text: 'PREFACE-MARK' },
    timestamp: 'STAMP-MARK',
    reactions: { emoji: ['R1', 'R2'], count: 9 },
    replies: [
      { from: 'REPLY-FROM-1', text: 'REPLY-MARK-1' },
      { from: 'REPLY-FROM-2', text: 'REPLY-MARK-2', side: 'sent' },
    ],
  };
  const browser = await puppeteer.launch();
  try {
    const dom = await probeStyles(browser, {
      template: 'chat-slide.html',
      tmpName: 'chat-fields-probe',
      data,
      evaluate: () => {
        const text = sel => document.querySelector(sel)?.textContent ?? null;
        return {
          bodyClasses: [...document.body.classList],
          avatars: [...document.querySelectorAll('.avatars .av')].map(a => a.textContent),
          title: text('.title'),
          count: text('.count'),
          kicker: text('.kicker'),
          headline: text('.headline'),
          sent: text('.sent-group .msg.sent'),
          handle: text('.sent-group .msg.sent .handle'),
          preface: text('.msg.recv.older'),
          stamp: text('.stamp'),
          reacts: text('.reacts'),
          replies: [...document.querySelectorAll('.msgs > .msg:not(.older)')].map(r => ({
            cls: r.className,
            text: r.textContent,
          })),
        };
      },
    });
    assert.deepEqual(dom.avatars, ['M1', 'M2', 'M3'], 'one avatar per member, in order');
    assert.equal(dom.title, 'TITLE-MARK');
    assert.equal(dom.count, '7 people');
    assert.equal(dom.kicker, 'KICKER-MARK');
    assert.equal(dom.headline, 'HEAD-MARK-1HEAD-MARK-2');
    assert.equal(dom.sent, 'SHARE-MARK (HANDLE-MARK)');
    assert.equal(dom.handle, 'HANDLE-MARK', 'payment annotation is highlighted');
    assert.equal(dom.preface, 'PREFACE-FROMPREFACE-MARK');
    assert.equal(dom.stamp, 'STAMP-MARK');
    assert.equal(dom.reacts, 'R1R29');
    assert.deepEqual(dom.replies, [
      { cls: 'msg recv', text: 'REPLY-FROM-1REPLY-MARK-1' },
      { cls: 'msg sent reply', text: 'REPLY-FROM-2REPLY-MARK-2' },
    ]);
    assert.ok(dom.bodyClasses.includes('iphone'), 'device class applied');
    assert.ok(dom.bodyClasses.includes('sent-accent'), 'sentStyle selects the sent bubble variant');
  } finally {
    await browser.close();
  }
});

test('reply copy names no payment rail', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  // A reply naming a rail can contradict the share text rendered directly above
  // it: Wolfgang pays Maria by Venmo but Phil by Zelle, and the handle
  // highlighting makes "Zelle (123)456-7890" one of the most prominent strings
  // on the slide. Replies stay rail-agnostic ("sent", "paid ...").
  const RAILS = /venmo|zelle|paypal|cash ?app|apple pay/i;
  for (const slide of SLIDES) {
    for (const r of slide.replies ?? []) {
      assert.ok(
        !RAILS.test(r.text),
        `slide ${slide.n} reply from ${r.from} names a payment rail: "${r.text}"`,
      );
    }
  }
});

// This test asserts COMPUTED STYLE, not screenshot bytes, and that is load-bearing.
//
// It used to render three PNGs and compare the buffers. That was unsound: the
// renderer is nondeterministic. Identical input differs by +/-1 per channel
// between runs, and measurement showed this happens on layout:'hero' too --
// roughly 1 render in 3 -- contradicting an earlier note here that claimed hero
// was byte-stable. So the byte assertion failed intermittently on correct code.
//
// The failure mode was far worse than a flake. When assert.deepEqual fails on two
// ~324KB Buffers, Node formats them into a diff with maxArrayLength: Infinity,
// which exhausts the 4GB heap and aborts the ENTIRE test file with exit 134
// before any result is reported. That looked like "a render OOM" and was
// misattributed to slide 4's config, which this test never even reads.
//
// Computed style is invariant to rasterization noise, so this version is
// deterministic by construction rather than by luck, allocates nothing large,
// and asserts the wiring contract more directly than bytes did. If you are
// tempted to go back to comparing images, don't -- and if you must compare
// buffers anywhere, use Buffer.equals inside assert.ok so a failure cannot
// trigger Node's buffer diff formatter.
test('captureZoom scales the capture and defaults to inert', async () => {
  const browser = await puppeteer.launch();
  try {
    const base = {
      kicker: 'Saved Players',
      headline: ['Your Table,', 'On Every Device'],
      capture: '../test/fixtures/placeholder-capture.png',
      device: 'iphone',
      // captureZoom is layout-independent, so any layout exercises the same
      // wiring; hero is kept purely for continuity with the previous version.
      layout: 'hero',
      cards: [],
    };

    // Hydrate and load the real template, then read the CSSOM. Deliberately no
    // screenshot: there is no large buffer anywhere in this test.
    const template = path.join(here, '..', 'templates', 'device-slide.html');
    const raw = await readFile(template, 'utf8');
    const probe = async (extra) => {
      const html = raw.replace('/*__SLIDE_JSON__*/null', JSON.stringify({ ...base, ...extra }));
      const tmp = path.join(path.dirname(template), '.tmp-capture-zoom-probe.html');
      await writeFile(tmp, html);
      const page = await browser.newPage();
      try {
        await page.setViewport({ width: 1290, height: 2796, deviceScaleFactor: 1 });
        await page.goto(pathToFileURL(tmp).href, { waitUntil: 'networkidle0' });
        return await page.evaluate(() => {
          const cap = document.querySelector('.capture');
          const cs = getComputedStyle(cap);
          return {
            zoomAttr: document.querySelector('.device').hasAttribute('data-zoom'),
            transform: cs.transform,
            transformOrigin: cs.transformOrigin,
            captureWidth: cap.clientWidth,
          };
        });
      } finally {
        await page.close();
        await rm(tmp, { force: true });
      }
    };

    const omitted = await probe({});
    const explicitOne = await probe({ captureZoom: 1 });
    const zoomed = await probe({ captureZoom: 2 });

    // Omitting captureZoom and passing exactly 1 must both be fully inert:
    // no [data-zoom] hook and NO transform at all. An identity transform is not
    // a no-op -- it promotes .capture to its own compositing layer -- which is
    // what keeps slides 1, 2, 3 and 5 rendering unchanged from before this
    // feature existed. Asserting transform === 'none' checks that directly,
    // where the old byte comparison could only check it by side effect.
    const inert = ({ zoomAttr, transform }) => ({ zoomAttr, transform });
    assert.deepEqual(inert(omitted), { zoomAttr: false, transform: 'none' },
      'omitting captureZoom must emit no transform');
    assert.deepEqual(inert(explicitOne), { zoomAttr: false, transform: 'none' },
      'captureZoom: 1 must be treated exactly like omitting it');

    // A non-default zoom must actually reach the DOM and the CSSOM. Without
    // this the template wiring could regress silently and every other test
    // stays green.
    assert.equal(zoomed.zoomAttr, true, 'captureZoom: 2 must set [data-zoom]');
    assert.equal(zoomed.transform, 'matrix(2, 0, 0, 2, 0, 0)',
      'captureZoom: 2 must apply scale(2) to .capture');

    // The knob's whole documented semantic -- pin the status bar, push the
    // surplus past the frame's BOTTOM edge -- lives in transform-origin, not
    // in the scale. Flipping it to `center` silently converts this into a
    // symmetric crop that also eats the top, and every other assertion in
    // this test stays green. Assert the origin rather than the scale alone.
    const [originX, originY] = zoomed.transformOrigin.split(' ');
    assert.equal(originY, '0px',
      'captureZoom must scale from the TOP edge, not the element centre');
    assert.ok(Math.abs(parseFloat(originX) - zoomed.captureWidth / 2) < 1,
      `captureZoom must scale from the horizontal centre (origin x ${originX}, `
      + `capture width ${zoomed.captureWidth})`);
  } finally {
    await browser.close();
  }
});

test('chat surface is a bleeding, top-clipping panel', async () => {
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');
  const html = await readFile(path.join(here, '..', 'templates', 'chat-slide.html'), 'utf8');

  // The panel is the positioned root of the chat scene.
  assert.ok(html.includes('class="surface"'), 'chat-slide.html must wrap the scene in .surface');
  // Note the closing quote: this does NOT match the `class="thread-head"` that
  // stays in the template, only a bare `class="thread"` wrapper.
  assert.ok(!html.includes('class="thread"'), '.thread is replaced by .surface');

  // Surface colour is a shared custom property: the avatar border (Task 5) must
  // match it exactly, so it cannot be duplicated as a literal.
  assert.ok(css.includes('--surface: #131315'), 'base.css must define --surface');
  assert.ok(css.includes('--surface-line:'), 'base.css must define --surface-line');

  // Bleeds off the bottom edge, so its bottom corners are never in frame.
  assert.match(css, /\.surface\s*\{[^}]*bottom:\s*-60px/s, '.surface must bleed past the bottom edge');
  assert.match(css, /\.surface\s*\{[^}]*border-radius:\s*56px 56px 0 0/s, '.surface has top corners only');

  // Load-bearing: clipping + a bottom-anchored, shrinkable list is what makes
  // surplus content clip at the TOP instead of becoming whitespace.
  assert.match(css, /\.surface\s*\{[^}]*overflow:\s*hidden/s, '.surface must clip');
  assert.match(css, /\.msgs\s*\{[^}]*min-height:\s*0/s, '.msgs needs min-height:0 or the panel overflows itself');
  assert.match(css, /\.msgs\s*\{[^}]*justify-content:\s*flex-end/s, '.msgs must be bottom-anchored');
  assert.ok(!/\.msgs\s*\{[^}]*margin-top:\s*auto/s.test(css), 'margin-top:auto is replaced by justify-content');
});

test('chat surface has a compose bar pinned to its bottom row', async () => {
  const html = await readFile(path.join(here, '..', 'templates', 'chat-slide.html'), 'utf8');
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');

  assert.ok(html.includes('class="compose"'), 'chat-slide.html must render a compose bar');
  assert.ok(html.includes('Message'), 'compose bar needs a placeholder');

  // Fixed row: it must not absorb slack, or it competes with .msgs for the
  // space and the panel stops filling.
  assert.match(css, /\.compose\s*\{[^}]*flex:\s*0 0 auto/s, '.compose must be a fixed row');

  // Judged at thumbnail scale, so the placeholder cannot go below 40px.
  const field = css.match(/\.compose \.field\s*\{([^}]*)\}/s);
  assert.ok(field, 'base.css must style .compose .field');
  const size = Number(field[1].match(/font-size:\s*(\d+)px/)[1]);
  assert.ok(size >= 40, `.compose .field font-size is ${size}px, must be >= 40px`);
});

test('sent-side replies are supported and stay rail-agnostic', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const html = await readFile(path.join(here, '..', 'templates', 'chat-slide.html'), 'utf8');

  // Absent `side` must keep the existing received styling: the
  // 'chat-slide renders at iPhone size' test passes replies without it.
  assert.ok(html.includes("r.side === 'sent'"), 'template must branch on reply side');

  // July's slide 3 had exactly one, to balance the bottom-right; the 2.1.0 slide 3
  // puts the friend's phone there instead, so at most one.
  const sent = SLIDES.flatMap((s) => s.replies ?? []).filter((r) => r.side === 'sent');
  assert.ok(sent.length <= 1, `at most one sent-side reply, got ${sent.length}`);
  // The global rail contract applies to every reply regardless of side; this
  // asserts a sent-side one is not accidentally exempted.
  for (const r of sent) assert.ok(!/venmo|zelle|paypal|cash ?app|apple pay/i.test(r.text));
});

test('share bubble is grouped with its reaction pill and receipt', async () => {
  const html = await readFile(path.join(here, '..', 'templates', 'chat-slide.html'), 'utf8');
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');

  assert.ok(html.includes('sent-group'), 'share bubble must live in a .sent-group');
  assert.ok(html.includes('Delivered'), 'template must render a delivery receipt');
  assert.ok(html.includes('if (SLIDE.reactions)'), 'reactions must be guarded');

  // The group has no gap, so the pill's negative margin is an exact overlap
  // rather than being partly eaten by .msgs' 28px gap.
  assert.match(css, /\.sent-group\s*\{[^}]*align-items:\s*flex-end/s, '.sent-group is right-aligned');
  assert.ok(!/\.sent-group\s*\{[^}]*gap:/s.test(css), '.sent-group must not set a gap');
});

test('avatars are legible and punched out of the surface', async () => {
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');
  const av = css.match(/\.avatars \.av\s*\{([^}]*)\}/s);
  assert.ok(av, 'base.css must style .avatars .av');

  // -34px on 84px circles mashed D/M/P/W into an unreadable blob.
  const overlap = Number(av[1].match(/margin-left:\s*-(\d+)px/)[1]);
  assert.ok(overlap <= 22, `avatar overlap is -${overlap}px, must be <= -22px to stay legible`);

  // The avatars now sit on the panel, not the gradient. The border must match
  // the surface exactly or the punched-out effect breaks -- hence the shared
  // custom property rather than a duplicated literal.
  assert.match(av[1], /border:[^;]*var\(--surface\)/, 'avatar border must use var(--surface)');
});

// Hydrate the real device template and read the CSSOM. Deliberately no
// screenshot: this allocates no large buffers, so a failing assertion cannot
// trigger Node's buffer diff formatter (see the captureZoom test's note above).
async function probeStyles(browser, { data, tmpName, evaluate, template: templateName = 'device-slide.html' }) {
  const template = path.join(here, '..', 'templates', templateName);
  const raw = await readFile(template, 'utf8');
  const html = raw.replace('/*__SLIDE_JSON__*/null', JSON.stringify(data));
  const tmp = path.join(path.dirname(template), `.tmp-${tmpName}.html`);
  await writeFile(tmp, html);
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 1290, height: 2796, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(tmp).href, { waitUntil: 'networkidle0' });
    return await page.evaluate(evaluate);
  } finally {
    await page.close();
    await rm(tmp, { force: true });
  }
}

const BASE_SLIDE = {
  kicker: 'Settle Up',
  headline: ['Who Pays Who', 'And How'],
  capture: '../test/fixtures/placeholder-capture.png',
  device: 'iphone',
  layout: 'hero',
  cards: [],
};

test('canvas background is a flat colour, not a gradient', async () => {
  const browser = await puppeteer.launch();
  try {
    const cs = await probeStyles(browser, {
      data: BASE_SLIDE,
      tmpName: 'bg-probe',
      evaluate: () => {
        const s = getComputedStyle(document.body);
        return { backgroundImage: s.backgroundImage, backgroundColor: s.backgroundColor };
      },
    });
    assert.equal(cs.backgroundImage, 'none', 'body must not paint a gradient');
    assert.equal(cs.backgroundColor, 'rgb(42, 10, 51)', 'body must be flat #2A0A33');
  } finally {
    await browser.close();
  }
});

test('custom properties left dead by the flat background are removed', async () => {
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');
  for (const dead of ['--bg-top', '--bg-mid', '--bg-glow']) {
    assert.ok(!css.includes(dead), `base.css still references dead property ${dead}`);
  }
});

test('layout-top scrim fades into the flat background colour', async () => {
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');
  const rule = css.match(/body\.layout-top \.caption::before \{[\s\S]*?\}/);
  assert.ok(rule, 'expected a body.layout-top .caption::before rule');
  assert.ok(
    rule[0].includes('rgba(42,10,51,.98)'),
    'the scrim\'s bottom stop must match the flat background #2A0A33, '
    + `otherwise it bands against it. Rule was:\n${rule[0]}`,
  );
});

// The rail is a gradient BORDER, which plain CSS cannot express: a solid border
// takes one colour, and border-image ignores border-radius. The working
// construction is a transparent border plus two background layers clipped to
// different boxes -- screen to padding-box, rail to border-box. Assert the clip
// pair directly: it is the whole trick, and losing it silently reverts the rail
// to a flat transparent border with the screen bleeding under it.
test('device frame is a gradient rail, not a solid border', async () => {
  const browser = await puppeteer.launch();
  try {
    const cs = await probeStyles(browser, {
      data: BASE_SLIDE,
      tmpName: 'rail-probe',
      evaluate: () => {
        const s = getComputedStyle(document.querySelector('.device'));
        return {
          borderTopWidth: s.borderTopWidth,
          borderTopColor: s.borderTopColor,
          borderTopLeftRadius: s.borderTopLeftRadius,
          backgroundClip: s.backgroundClip || s.webkitBackgroundClip,
          backgroundOrigin: s.backgroundOrigin,
          backgroundImage: s.backgroundImage,
        };
      },
    });

    // This Chrome build snaps border-width to the nearest multiple of 0.8px
    // under the host's 1.25x display scaling (confirmed: 11 -> 10.4, 17 -> 16.8,
    // reproducible on a bare <div style="border:11px solid red">, unrelated to
    // any CSS in this file). A tolerance keeps the assertion meaningful -- it
    // still rejects the old 17px rail -- while staying portable to a 100%-DPI
    // environment where 11px would serialise exactly.
    const railWidth = parseFloat(cs.borderTopWidth);
    assert.ok(Math.abs(railWidth - 11) < 1,
      `rail must be ~11px; got ${cs.borderTopWidth}`);
    assert.equal(cs.borderTopColor, 'rgba(0, 0, 0, 0)',
      'the border itself must be transparent -- the rail is painted by the border-box background layer');
    assert.equal(cs.borderTopLeftRadius, '74px', 'rail radius must be 74px');
    assert.equal(cs.backgroundClip, 'padding-box, border-box',
      'screen layer must clip to padding-box and the rail layer to border-box');
    assert.equal(cs.backgroundOrigin, 'border-box, border-box',
      'both layers must originate at the border box or the rail gradient is offset');

    const layers = cs.backgroundImage.match(/linear-gradient/g) ?? [];
    assert.equal(layers.length, 2,
      `expected exactly 2 background layers (screen + rail), got ${layers.length}: ${cs.backgroundImage}`);
    assert.ok(cs.backgroundImage.includes('138deg'),
      `rail gradient must run at 138deg so the highlight lands on the upper-left edge: ${cs.backgroundImage}`);
  } finally {
    await browser.close();
  }
});

test('rail colours are tunable from custom properties', async () => {
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');
  // Assert the knob is BOTH declared and wired up. Checking only that the name
  // appears would still pass if someone pasted devtools output back into the
  // gradient (devtools resolves var() away), orphaning the :root declarations
  // and silently killing the documented tuning knob. The computed-style test
  // above cannot catch that either -- it reads var() already resolved to rgb().
  for (const knob of ['--rail-hi', '--rail-lo']) {
    assert.ok(css.includes(`${knob}:`), `base.css must declare ${knob}`);
    assert.ok(css.includes(`var(${knob})`),
      `.device's rail gradient must reference var(${knob}), not a resolved colour`);
  }
  for (const dead of ['--frame', '--screen-bg']) {
    assert.ok(!css.includes(dead), `base.css still references dead property ${dead}`);
  }
});

test('chat avatars use auto-assigned colours, not Cash Cage purple', async () => {
  const html = await readFile(path.join(here, '..', 'templates', 'chat-slide.html'), 'utf8');
  const decl = html.match(/const AV_COLORS = \[([^\]]*)\]/);
  assert.ok(decl, 'chat-slide.html must declare AV_COLORS');
  const colours = decl[1].match(/#[0-9A-Fa-f]{6}/g) ?? [];

  // Four contacts (D/M/P/W) are rendered in the header.
  assert.equal(colours.length, 4, `expected 4 avatar colours, got ${colours.length}`);

  // The point of the slide is that the chat is NOT Cash Cage's. A row of brand
  // purples is what made the panel read as an in-app feature.
  assert.deepEqual(
    colours.map((c) => c.toUpperCase()),
    ['#FF9500', '#30D158', '#FF453A', '#64D2FF'],
    'avatars must be mixed auto-assigned colours',
  );
});

test('sent bubbles read as a third-party client, not a Cash Cage surface', async () => {
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');

  const sent = css.match(/\n\.msg\.sent\s*\{([^}]*)\}/s);
  assert.ok(sent, 'base.css must style .msg.sent');

  // iMessage blue. The slide's whole point is that this text has LEFT the app,
  // so the bubble carrying it must not be painted in the app's own palette.
  assert.match(sent[1], /background:\s*#0A84FF/i, 'sent bubble must be iMessage blue');
  // The purple ring existed to separate a dark tinted bubble from a dark panel.
  // A saturated fill needs no ring, and the ring was brand purple.
  assert.ok(!/176,\s*114,\s*187/.test(sent[1]), 'sent bubble must not keep the purple ring');

  // Legibility on blue: both the handle spans and the sender label were tuned
  // for a dark bubble and go muddy on #0A84FF.
  assert.match(css, /\.msg\.sent \.handle\s*\{[^}]*color:\s*#E8D0F0/is,
    'handles need a pale tint to read on blue');
  assert.match(css, /\.msg\.sent \.from\s*\{[^}]*color:\s*rgba\(255,\s*255,\s*255,\s*\.72\)/is,
    'the sender label needs a white tint to read on blue');

  // The handles are CONTENT (Cash Cage's output) and stay in the purple family;
  // only the container is de-branded.
  assert.match(css, /\.msg \.handle\s*\{[^}]*color:\s*#B072BB/is,
    'the base handle colour stays brand purple');
});

test('compose bar and surface carry no Cash Cage brand purple', async () => {
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');

  const send = css.match(/\.compose \.send\s*\{([^}]*)\}/s);
  assert.ok(send, 'base.css must style .compose .send');
  // Matches iOS Messages' blue send arrow, and matches the sent bubble from
  // Task 2 -- one accent for the whole third-party client.
  assert.match(send[1], /background:\s*#0A84FF/i, 'send button must be iMessage blue');
  assert.ok(!/#B072BB/i.test(send[1]), 'send button must drop the brand purple');

  // #141016 is blue-shifted enough to read faintly purple against the flat
  // purple canvas, which undercuts the "generic messaging app" intent its own
  // comment states. #131315 is neutral.
  assert.ok(css.includes('--surface: #131315'), '--surface must be a neutral dark');

  // Nothing in the chat chrome may carry brand purple. The handle spans are
  // content, not chrome, and are asserted separately.
  const chrome = ['.thread-head', '.avatars .av', '.compose', '.compose .field',
                  '.compose .send', '.reacts', '.receipt', '.stamp', '.msg.recv',
                  '.msg.sent', 'body.sent-accent .msg.sent'];
  for (const sel of chrome) {
    const rule = css.match(new RegExp(`\\n${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`, 's'));
    // A selector that stops matching (renamed, merged into a comma-list, moved
    // under a media query) must fail loudly, not silently drop out of the
    // guard -- a `continue` here would let this brand-purple check erode to
    // zero coverage while the suite stayed green.
    assert.ok(rule, `${sel} must exist in base.css for the brand-purple guard to mean anything`);
    assert.ok(!/#B072BB/i.test(rule[1]), `${sel} must not use brand purple`);
  }
});

// Pins the shipping branch. At the visual gate, grey (`sentStyle: 'accent'`)
// was selected over the originally-planned iMessage blue on measured
// accessibility: blue's white body text is 3.65:1 against #0A84FF, below WCAG
// AA, and the purple @handles in the share text lose 63% of their separation
// from body text on blue (deltaE 23.3) versus grey (deltaE 42.8). The blue
// branch stays in base.css as a documented, non-selected alternative -- but
// nothing else asserts which branch actually renders. Without this test,
// deleting `sentStyle: 'accent'` from slides.config.mjs silently reverts
// slide 3 to the rejected, WCAG-failing blue bubble while every other test
// stays green.
test('slide 3 selects the grey sent-bubble variant, not the rejected blue default', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const slide3 = SLIDES.find((s) => s.n === 3);
  assert.ok(slide3, 'expected a slide with n === 3');
  assert.equal(slide3.sentStyle, 'accent', 'slide 3 must select the grey sent bubble via sentStyle: "accent"');
});

// ---- slide 3 layout guard ----

// Measures the shipping slide 3 (from slides.config.mjs) in a live page. Returns
// every .msg's box next to the canvas height and the .msgs list's own box.
async function measureChat(browser, slide) {
  return probeStyles(browser, {
    template: 'chat-slide.html',
    tmpName: 'chat-clip-probe',
    data: { ...slide, device: 'iphone' },
    evaluate: () => {
      const list = document.querySelector('.msgs').getBoundingClientRect();
      return {
        innerHeight: window.innerHeight,
        list: { top: list.top, bottom: list.bottom },
        msgs: [...document.querySelectorAll('.msg')].map(el => {
          const r = el.getBoundingClientRect();
          return { text: el.textContent.slice(0, 40), top: r.top, bottom: r.bottom };
        }),
      };
    },
  });
}

test('chat slide content fits the canvas', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const slide = SLIDES.find(s => s.template === 'chat-slide.html');
  const browser = await puppeteer.launch();
  try {
    const m = await measureChat(browser, slide);
    assert.ok(m.msgs.length > 0, 'chat slide rendered no .msg elements');
    // .msgs is bottom-anchored and clips its own overflow, so surplus content does
    // NOT run off the bottom: it pushes the oldest bubbles up past the list's top
    // edge, where they are cut off. Measured 2026-11-24 with two extra long replies:
    // the last bubble still ended at y=2581, while the preface moved from y=838 to
    // y=34 and the share bubble's top from 1139 to 335, both above the list top
    // (795). So the check is both edges of the list, plus the canvas bottom.
    // Layout coordinates are floats: a bubble flush with the list edge measured
    // 0.0001px past it (2582.40015 vs 2582.40002), so allow half a pixel.
    const EPS = 0.5;
    for (const msg of m.msgs) {
      assert.ok(
        msg.top >= m.list.top - EPS,
        `"${msg.text}" starts at y=${msg.top}, above the message list's top edge (${m.list.top}): clipped`,
      );
      assert.ok(
        msg.bottom <= Math.min(m.list.bottom, m.innerHeight) + EPS,
        `"${msg.text}" ends at y=${msg.bottom}, past the list (${m.list.bottom}) or canvas (${m.innerHeight})`,
      );
    }
  } finally {
    await browser.close();
  }
});

test('og card renders at 1200x630', async () => {
  const { renderOgCard } = await import('../og.mjs');
  const out = path.join(here, 'out', 'og.png');
  const browser = await puppeteer.launch();
  try {
    await renderOgCard(browser, out);
  } finally {
    await browser.close();
  }
  assert.deepEqual(pngSize(await readFile(out)), { width: 1200, height: 630 });
});

// ---- E1: two-phone (duo) and chat-plus-phone layouts ----

const PLACEHOLDER = '../test/fixtures/placeholder-capture.png';
const PLACEHOLDER_2 = '../test/fixtures/placeholder-capture.png?second';

test('duo layout renders two framed captures', async () => {
  const browser = await puppeteer.launch();
  try {
    const dom = await probeStyles(browser, {
      tmpName: 'duo-probe',
      data: { ...BASE_SLIDE, layout: 'duo', capture: PLACEHOLDER, capture2: PLACEHOLDER_2, deviceWidth2: '50%', deviceY2: '20%' },
      evaluate: () => {
        const devices = [...document.querySelectorAll('.device')];
        const boxes = devices.map((d) => d.getBoundingClientRect());
        return {
          bodyDuo: document.body.classList.contains('layout-duo'),
          devices: devices.length,
          secondClass: devices[1]?.className ?? null,
          srcs: [...document.querySelectorAll('.device .capture')].map((c) => c.getAttribute('src')),
          w2: devices[1]?.style.getPropertyValue('--device-width-2') ?? null,
          y2: devices[1]?.style.getPropertyValue('--device-y-2') ?? null,
          centers: boxes.map((b) => b.left + b.width / 2),
        };
      },
    });
    assert.ok(dom.bodyDuo, 'body.layout-duo applied');
    assert.equal(dom.devices, 2);
    assert.match(dom.secondClass, /\bsecond\b/);
    assert.deepEqual(dom.srcs, [PLACEHOLDER, PLACEHOLDER_2]);
    assert.equal(dom.w2, '50%');
    assert.equal(dom.y2, '20%');
    // Two phones side by side or overlapped, never stacked on one centre line.
    assert.ok(dom.centers[0] < dom.centers[1], `first phone left of second: ${dom.centers}`);
  } finally {
    await browser.close();
  }
  const css = await readFile(path.join(here, '..', 'templates', 'base.css'), 'utf8');
  assert.ok(css.includes('body.layout-duo .device'), 'base.css has a body.layout-duo .device block');
  assert.ok(css.includes('var(--device-width-2'), 'second phone sized from --device-width-2');
  assert.ok(css.includes('var(--device-y-2'), 'second phone positioned from --device-y-2');
});

test('a device slide without capture2 has one device', async () => {
  const browser = await puppeteer.launch();
  try {
    const n = await probeStyles(browser, {
      tmpName: 'single-probe',
      data: { ...BASE_SLIDE },
      evaluate: () => document.querySelectorAll('.device').length,
    });
    assert.equal(n, 1);
  } finally {
    await browser.close();
  }
});

const CHAT_BASE = {
  device: 'iphone',
  kicker: 'Share & Pay',
  headline: ['Tap The Link,', 'Pay In One Tap'],
  sentStyle: 'accent',
  shareText: 'Friday Night Poker\n\nView the game and pay with a tap:',
  chat: { title: 'The Fishes', members: ['D', 'M', 'P', 'W'], count: 6 },
};
const LINK = {
  title: 'LINK-TITLE-MARK',
  description: 'LINK-DESC-MARK',
  domain: 'cashcage-app.web.app',
  image: '../../../public/og-share.png',
};

test('linkPreview renders title, description and domain, and no raw URL', async () => {
  const browser = await puppeteer.launch();
  try {
    const dom = await probeStyles(browser, {
      template: 'chat-slide.html',
      tmpName: 'link-probe',
      data: { ...CHAT_BASE, linkPreview: LINK, reactions: { emoji: ['A'], count: 2 } },
      evaluate: () => {
        const group = document.querySelector('.sent-group');
        const kids = [...group.children].map((c) => c.className);
        return {
          text: document.querySelector('.msgs').textContent,
          kids,
          img: group.querySelector('.link img')?.getAttribute('src') ?? null,
        };
      },
    });
    for (const s of [LINK.title, LINK.description, LINK.domain]) assert.ok(dom.text.includes(s), s);
    assert.ok(!/https?:\/\//.test(dom.text), 'no raw URL in the thread');
    assert.equal(dom.img, LINK.image);
    // Order inside the group: share bubble, link card, reaction pill, receipt.
    assert.deepEqual(dom.kids.map((k) => k.split(' ').pop()), ['sent', 'link', 'reacts', 'receipt']);
  } finally {
    await browser.close();
  }
});

test('chat-phone layout renders a framed device in front of the chat', async () => {
  const browser = await puppeteer.launch();
  try {
    const dom = await probeStyles(browser, {
      template: 'chat-slide.html',
      tmpName: 'chat-phone-probe',
      data: { ...CHAT_BASE, linkPreview: LINK, phone: { capture: PLACEHOLDER, x: '30%', tilt: '5deg' } },
      evaluate: () => {
        const dev = document.querySelector('.device');
        const stage = document.querySelector('.stage');
        return {
          layout: document.body.classList.contains('layout-chat-phone'),
          hasDevice: !!dev,
          src: dev?.querySelector('.capture')?.getAttribute('src') ?? null,
          phoneX: dev?.style.getPropertyValue('--phone-x') ?? null,
          tilt: dev?.style.getPropertyValue('--phone-tilt') ?? null,
          deviceBottom: dev ? dev.getBoundingClientRect().bottom : null,
          stageZ: Number(getComputedStyle(stage).zIndex),
          surfaceZ: Number(getComputedStyle(document.querySelector('.surface')).zIndex),
          h: window.innerHeight,
        };
      },
    });
    assert.ok(dom.layout, 'body.layout-chat-phone applied');
    assert.ok(dom.hasDevice, 'a framed device is rendered');
    assert.equal(dom.src, PLACEHOLDER);
    assert.equal(dom.phoneX, '30%');
    assert.equal(dom.tilt, '5deg');
    assert.ok(dom.stageZ > dom.surfaceZ, `phone (z ${dom.stageZ}) must sit in front of the chat (z ${dom.surfaceZ})`);
    assert.ok(dom.deviceBottom > dom.h, 'device bleeds off the bottom edge');
  } finally {
    await browser.close();
  }
});

// Heagen's pick (2026-12-05): the phone may cover part of the preview card, never
// the share message. Its top edge (the rotated box's highest point) must clear
// the share bubble on the shipping slide 3.
test('slide 3 phone leaves the whole share message readable', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const slide = SLIDES.find((s) => s.template === 'chat-slide.html');
  assert.ok(slide.phone, 'slide 3 carries the friend phone');
  const browser = await puppeteer.launch();
  try {
    const m = await probeStyles(browser, {
      template: 'chat-slide.html',
      tmpName: 'chat-share-clear-probe',
      data: { ...slide, device: 'iphone' },
      evaluate: () => ({
        shareBottom: document.querySelector('.sent-group .msg.sent').getBoundingClientRect().bottom,
        deviceTop: document.querySelector('.device').getBoundingClientRect().top,
      }),
    });
    assert.ok(m.deviceTop >= m.shareBottom, `phone top ${m.deviceTop} covers the share message (ends ${m.shareBottom})`);
  } finally {
    await browser.close();
  }
});

test('a chat slide without phone has no device', async () => {
  const browser = await puppeteer.launch();
  try {
    const n = await probeStyles(browser, {
      template: 'chat-slide.html',
      tmpName: 'chat-nophone-probe',
      data: { ...CHAT_BASE },
      evaluate: () => [document.querySelectorAll('.device').length, document.querySelectorAll('.link').length],
    });
    assert.deepEqual(n, [0, 0]);
  } finally {
    await browser.close();
  }
});

// Resolve a slide for one device exactly as render.mjs does (shallow perDevice merge).
function resolveSlide(slide, deviceId) {
  return { ...slide, device: deviceId, ...(slide.perDevice?.[deviceId] ?? {}) };
}

function captureFiles(slides, deviceId) {
  return slides
    .map((s) => resolveSlide(s, deviceId))
    .flatMap((s) => [s.capture, s.capture2, s.phone?.capture])
    .filter(Boolean);
}

// A cropped screenshot or a screen-recording frame would stretch inside the device frame.
test('every iPhone capture exists and is 1179x2556', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const files = captureFiles(SLIDES, 'iphone');
  assert.ok(files.length >= 7, `expected at least 7 captures, got ${files.length}`);
  for (const rel of files) {
    const buf = await readFile(path.join(here, '..', 'templates', rel));
    assert.deepEqual(pngSize(buf), { width: 1179, height: 2556 }, rel);
  }
});

test('every iPad capture exists, is 1640x2360 and comes from the iPad set', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const files = captureFiles(SLIDES, 'ipad');
  assert.ok(files.length >= 7, `expected at least 7 captures, got ${files.length}`);
  for (const rel of files) {
    assert.ok(/2\.1\.\d-ipad\//.test(rel), `${rel} is not an iPad capture`);
    const buf = await readFile(path.join(here, '..', 'templates', rel));
    assert.deepEqual(pngSize(buf), { width: 1640, height: 2360 }, rel);
  }
});

test('DEVICES has the 13-inch iPad', async () => {
  const { DEVICES } = await import('../slides.config.mjs');
  assert.deepEqual(DEVICES.ipad, { width: 2064, height: 2752, dir: 'ipad-13' });
});

test('slide copy is shared across devices', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  for (const slide of SLIDES) {
    for (const [id, over] of Object.entries(slide.perDevice ?? {})) {
      for (const key of ['kicker', 'headline', 'shareText', 'linkPreview', 'chat']) {
        assert.ok(!(key in over), `slide ${slide.n} perDevice.${id} overrides ${key}`);
      }
    }
  }
});

test('iPad slides use no cards or size them from the iPad capture', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  for (const slide of SLIDES) {
    const s = resolveSlide(slide, 'ipad');
    for (const c of s.cards ?? []) {
      assert.equal(c.captureWidth, 1640, `slide ${slide.n} card crops from a non-iPad width`);
    }
  }
});

test('chat-slide frames the friend device as the slide device', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const slide = SLIDES.find((s) => s.template === 'chat-slide.html');
  const browser = await puppeteer.launch();
  try {
    const probe = (deviceId) =>
      probeStyles(browser, {
        template: 'chat-slide.html',
        tmpName: `chat-frame-${deviceId}`,
        data: resolveSlide(slide, deviceId),
        evaluate: () => ({
          ipad: document.querySelectorAll('.device.ipad').length,
          iphone: document.querySelectorAll('.device.iphone').length,
          island: getComputedStyle(document.querySelector('.device .island')).display,
        }),
      });
    assert.deepEqual(await probe('ipad'), { ipad: 1, iphone: 0, island: 'none' });
    const phone = await probe('iphone');
    assert.equal(phone.iphone, 1);
    assert.equal(phone.ipad, 0);
    assert.notEqual(phone.island, 'none');
  } finally {
    await browser.close();
  }
});

test('iPad chat timestamp is a clock time', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const slide = SLIDES.find((s) => s.template === 'chat-slide.html');
  assert.match(slide.perDevice?.ipad?.timestamp ?? '', /^\d{1,2}:\d{2} [AP]M$/);
});

test('slide 1 says fewest payments, with no number or comparison', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const text = SLIDES[0].headline.join(' ');
  assert.match(text, /fewest payments/i);
  assert.doesNotMatch(text, /\d|%|than|other apps/i);
});

test('slide 4 is a duo: activity log behind, active screen in front', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const s4 = SLIDES.find((s) => s.n === 4);
  assert.equal(s4.layout, 'duo');
  // capture is the back phone, capture2 the front one (device-slide.html).
  assert.match(s4.capture, /2\.1\.2\/activity\.png$/);
  assert.match(s4.capture2, /2\.1\.2\/active\.png$/);
  assert.match(s4.perDevice.ipad.capture, /2\.1\.2-ipad\/activity\.png$/);
  assert.match(s4.perDevice.ipad.capture2, /2\.1\.2-ipad\/active\.png$/);
});

test('slides 1, 3 and 5 use the 2.1.2 captures', async () => {
  const { SLIDES } = await import('../slides.config.mjs');
  const [s1, s3, s5] = [1, 3, 5].map((n) => SLIDES.find((s) => s.n === n));
  assert.match(s1.capture, /2\.1\.2\/summary\.png$/);
  assert.match(s3.phone.capture, /2\.1\.2\/friend-shared\.png$/);
  assert.match(s5.capture, /2\.1\.2\/settings-banker\.png$/);
  assert.match(s3.shareText, /\$200\.00 from Daniel/);
});
