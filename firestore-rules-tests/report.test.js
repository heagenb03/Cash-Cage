const test = require('node:test');
const assert = require('node:assert/strict');
const {
  REPORT_TEXT_MAX,
  REPORT_IMAGE_MAX_BYTES,
  SUPPORT_EMAIL,
  validateReportPayload,
  describeTier,
  buildReportEmail,
  utcDayKey,
} = require('../functions/lib/report.js');

const validDevice = {
  appVersion: '2.1.1',
  profile: 'production',
  platform: 'android',
  osVersion: '14',
  model: 'Pixel 8',
  currency: 'USD',
};

function bytes(n, head) {
  const b = Buffer.alloc(n, 0x41);
  head.forEach((v, i) => { b[i] = v; });
  return b;
}
const jpeg = (n) => bytes(n, [0xff, 0xd8, 0xff]).toString('base64');
const png = (n) => bytes(n, [0x89, 0x50, 0x4e, 0x47]).toString('base64');

const base = { type: 'bug', text: 'hello', device: validDevice };

test('validateReportPayload accepts and trims', () => {
  const r = validateReportPayload({ type: 'bug', text: '  crash on summary  ', device: validDevice });
  assert.equal(r.ok, true);
  assert.equal(r.payload.text, 'crash on summary');
  assert.equal(r.imageBytes, null);
});

test('validateReportPayload rejections', async (t) => {
  const bad = [
    ['null', null],
    ['bad type', { ...base, type: 'other' }],
    ['blank text', { ...base, text: '   \n  ' }],
    ['2001 chars', { ...base, text: 'a'.repeat(REPORT_TEXT_MAX + 1) }],
    ['missing device', { type: 'bug', text: 'x' }],
    ['non-string device field', { ...base, device: { ...validDevice, model: 5 } }],
    ['long device field', { ...base, device: { ...validDevice, model: 'a'.repeat(101) } }],
  ];
  for (const [name, data] of bad) {
    await t.test(name, () => {
      const r = validateReportPayload(data);
      assert.equal(r.ok, false);
      assert.equal(typeof r.message, 'string');
    });
  }
});

test('validateReportPayload accepts exactly 2000 chars', () => {
  const r = validateReportPayload({ ...base, text: 'a'.repeat(REPORT_TEXT_MAX) });
  assert.equal(r.ok, true);
});

test('validateReportPayload screenshots', async (t) => {
  await t.test('small jpeg', () => {
    const r = validateReportPayload({ ...base, screenshot: jpeg(1000) });
    assert.equal(r.ok, true);
    assert.equal(r.imageBytes.length, 1000);
  });
  await t.test('max jpeg', () => {
    assert.equal(validateReportPayload({ ...base, screenshot: jpeg(REPORT_IMAGE_MAX_BYTES) }).ok, true);
  });
  await t.test('over max', () => {
    assert.equal(validateReportPayload({ ...base, screenshot: jpeg(REPORT_IMAGE_MAX_BYTES + 1) }).ok, false);
  });
  await t.test('png', () => {
    assert.equal(validateReportPayload({ ...base, screenshot: png(1000) }).ok, false);
  });
  await t.test('non-base64', () => {
    assert.equal(validateReportPayload({ ...base, screenshot: '%%%' }).ok, false);
  });
  await t.test('empty', () => {
    assert.equal(validateReportPayload({ ...base, screenshot: '' }).ok, false);
  });
});

test('describeTier', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  const day = 24 * 60 * 60 * 1000;
  const future = new Date(now.getTime() + 3 * day);
  const past = new Date(now.getTime() - day);
  assert.equal(describeTier(undefined, now), 'unknown');
  assert.equal(describeTier({ tier: 'pro' }, now), 'pro');
  assert.equal(describeTier({ tier: 'free', trialEndsAt: future }, now), 'trial until 2026-12-17');
  assert.equal(describeTier({ tier: 'free', trialEndsAt: { toDate: () => future } }, now), 'trial until 2026-12-17');
  assert.equal(describeTier({ tier: 'free', trialEndsAt: past }, now), 'free');
  assert.equal(describeTier({ tier: 'free', trialEndsAt: { toDate: () => past } }, now), 'free');
  assert.equal(describeTier({ tier: 'free' }, now), 'free');
  assert.equal(describeTier({}, now), 'unknown');
});

test('buildReportEmail', async (t) => {
  const createdAt = new Date('2026-12-14T12:34:56.000Z');
  const mk = (over) => buildReportEmail({
    reportId: 'rep123',
    uid: 'uid456',
    email: 'a@b.com',
    tierLabel: 'trial until 2026-12-17',
    payload: { type: 'bug', text: 'Line one\nline two', device: validDevice },
    createdAt,
    imageBytes: null,
    ...over,
  });

  await t.test('subject flattens whitespace', () => {
    assert.equal(mk().subject, '[Cash Cage bug] Line one line two');
  });
  await t.test('subject truncates', () => {
    const text = 'x'.repeat(100);
    const m = mk({ payload: { type: 'feature', text, device: validDevice } });
    assert.equal(m.subject, '[Cash Cage feature] ' + 'x'.repeat(60) + '…');
  });
  await t.test('addresses', () => {
    const m = mk();
    assert.equal(m.from, SUPPORT_EMAIL);
    assert.equal(m.to, SUPPORT_EMAIL);
    assert.equal(m.replyTo, 'a@b.com');
    assert.equal('replyTo' in mk({ email: null }) && mk({ email: null }).replyTo !== undefined, false);
  });
  await t.test('body', () => {
    const body = mk().text;
    for (const s of ['Line one\nline two', 'uid456', 'a@b.com', 'trial until 2026-12-17', 'rep123',
      ...Object.values(validDevice), '2026-12-14T12:34:56.000Z']) {
      assert.ok(body.includes(s), `missing ${s}`);
    }
  });
  await t.test('attachments', () => {
    assert.deepEqual(mk().attachments, []);
    const img = Buffer.from([0xff, 0xd8, 0xff, 1]);
    const a = mk({ imageBytes: img }).attachments;
    assert.equal(a.length, 1);
    assert.equal(a[0].filename, 'screenshot.jpg');
    assert.equal(a[0].contentType, 'image/jpeg');
    assert.equal(a[0].content, img);
  });
});

test('utcDayKey', () => {
  assert.equal(utcDayKey(new Date('2026-12-14T23:59:59Z')), '2026-12-14');
  assert.equal(utcDayKey(new Date('2026-12-15T00:00:00Z')), '2026-12-15');
});
