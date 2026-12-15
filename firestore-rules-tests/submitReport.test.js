/**
 * Emulator test for the submitReport callable logic (functions/lib/submitReport.js).
 * Deletes `users` and `reportStats` with the Admin SDK, so it must NEVER run
 * outside the Firestore emulator. Run via `npm run test:reports`.
 */
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST unset: refusing to run (would delete real data). Use `npm run test:reports`.');
}

// Same firebase-admin copy the compiled function uses: a second copy's Timestamp
// class fails the Admin SDK's instanceof check.
const admin = require('../functions/node_modules/firebase-admin');
const { handleSubmitReport } = require('../functions/lib/submitReport');

const NOW = new Date('2026-12-14T12:00:00Z');
const MIN = 60 * 1000;
let db;

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64');

function payload(overrides = {}) {
  return {
    type: 'bug',
    text: '  Something broke  ',
    device: {
      appVersion: '2.1.1', profile: 'production', platform: 'ios',
      osVersion: '18.0', model: 'iPhone16', currency: 'USD',
    },
    ...overrides,
  };
}

function makeDeps({ now = NOW, fail = false } = {}) {
  const sent = [];
  const sendMail = jest.fn(async (msg) => {
    if (fail) throw new Error('smtp down');
    sent.push(msg);
  });
  return { deps: { db, sendMail, now: () => now }, sent, sendMail };
}

const auth = (uid = 'u1') => ({ uid, email: `${uid}@example.com` });

async function clear() {
  for (const name of ['users', 'reportStats']) {
    await db.recursiveDelete(db.collection(name));
  }
}

async function codeOf(p) {
  try { await p; } catch (e) { return e; }
  throw new Error('expected rejection');
}

beforeAll(async () => {
  admin.initializeApp({ projectId: 'demo-cashcage' });
  db = admin.firestore();
  await db.collection('reportStats').limit(1).get();
}, 15000);

afterAll(async () => {
  await admin.app().delete();
});

beforeEach(clear, 60000);

async function counts() {
  const users = await db.collectionGroup('reports').get();
  const stats = await db.collection('reportStats').get();
  return { reports: users.size, stats: stats.size };
}

it('rejects a missing auth', async () => {
  const { deps, sendMail } = makeDeps();
  const e = await codeOf(handleSubmitReport(deps, undefined, payload()));
  expect(e.code).toBe('unauthenticated');
  expect(await counts()).toEqual({ reports: 0, stats: 0 });
  expect(sendMail).not.toHaveBeenCalled();
});

it('rejects an invalid payload', async () => {
  const { deps, sendMail } = makeDeps();
  const e = await codeOf(handleSubmitReport(deps, auth(), payload({ text: '   ' })));
  expect(e.code).toBe('invalid-argument');
  expect(await counts()).toEqual({ reports: 0, stats: 0 });
  expect(sendMail).not.toHaveBeenCalled();
});

it('stores a record and emails it', async () => {
  await db.doc('users/u1').set({ tier: 'pro' });
  const { deps, sent } = makeDeps();
  const res = await handleSubmitReport(deps, auth(), payload({ screenshot: jpeg }));
  expect(typeof res.reportId).toBe('string');
  const snap = await db.doc(`users/u1/reports/${res.reportId}`).get();
  const d = snap.data();
  expect(d.type).toBe('bug');
  expect(d.text).toBe('Something broke');
  expect(d.device.model).toBe('iPhone16');
  expect(d.tier).toBe('pro');
  expect(d.hasScreenshot).toBe(true);
  expect(d.createdAt.toDate().toISOString()).toBe(NOW.toISOString());
  expect('screenshot' in d).toBe(false);
  expect('emailFailed' in d).toBe(false);
  expect((await db.doc('reportStats/2026-12-14').get()).data().count).toBe(1);
  expect(sent).toHaveLength(1);
  expect(sent[0].attachments).toHaveLength(1);
  expect(sent[0].replyTo).toBe('u1@example.com');
});

it('no user doc still sends with tier unknown', async () => {
  const { deps, sent } = makeDeps();
  const res = await handleSubmitReport(deps, auth(), payload());
  const d = (await db.doc(`users/u1/reports/${res.reportId}`).get()).data();
  expect(d.tier).toBe('unknown');
  expect(sent[0].text).toContain('unknown');
});

async function submitN(n, uid, now) {
  const { deps, sendMail } = makeDeps({ now });
  for (let i = 0; i < n; i++) await handleSubmitReport(deps, auth(uid), payload());
  return sendMail;
}

it('sixth report within an hour is refused', async () => {
  const sendMail = await submitN(5, 'u1', NOW);
  const later = makeDeps({ now: new Date(NOW.getTime() + 59 * MIN) });
  const e = await codeOf(handleSubmitReport(later.deps, auth(), payload()));
  expect(e.code).toBe('resource-exhausted');
  expect(e.details.reason).toBe('user-limit');
  expect((await db.collection('users/u1/reports').get()).size).toBe(5);
  expect((await db.doc('reportStats/2026-12-14').get()).data().count).toBe(5);
  expect(sendMail).toHaveBeenCalledTimes(5);
  expect(later.sendMail).not.toHaveBeenCalled();
});

it('rolling window frees up', async () => {
  await submitN(5, 'u1', NOW);
  const later = makeDeps({ now: new Date(NOW.getTime() + 61 * MIN) });
  const res = await handleSubmitReport(later.deps, auth(), payload());
  expect(typeof res.reportId).toBe('string');
});

it('limit is per user', async () => {
  await submitN(5, 'u1', NOW);
  const { deps } = makeDeps();
  const res = await handleSubmitReport(deps, auth('u2'), payload());
  expect(typeof res.reportId).toBe('string');
});

it('global brake', async () => {
  await db.doc('reportStats/2026-12-14').set({ count: 50 });
  const { deps } = makeDeps();
  const e = await codeOf(handleSubmitReport(deps, auth(), payload()));
  expect(e.code).toBe('resource-exhausted');
  expect(e.details.reason).toBe('daily-limit');
  expect((await db.collection('users/u1/reports').get()).size).toBe(0);

  const next = makeDeps({ now: new Date('2026-12-15T00:00:01Z') });
  await handleSubmitReport(next.deps, auth(), payload());
  expect((await db.doc('reportStats/2026-12-15').get()).data().count).toBe(1);
});

it('failed send keeps the record and counts it', async () => {
  const bad = makeDeps({ fail: true });
  const e = await codeOf(handleSubmitReport(bad.deps, auth(), payload()));
  expect(e.code).toBe('internal');
  const recs = await db.collection('users/u1/reports').get();
  expect(recs.size).toBe(1);
  expect(recs.docs[0].data().emailFailed).toBe(true);
  expect((await db.doc('reportStats/2026-12-14').get()).data().count).toBe(1);

  for (let i = 0; i < 4; i++) await codeOf(handleSubmitReport(bad.deps, auth(), payload()));
  const sixth = await codeOf(handleSubmitReport(bad.deps, auth(), payload()));
  expect(sixth.code).toBe('resource-exhausted');
  expect(sixth.details.reason).toBe('user-limit');
});

it('concurrent reports never exceed the limit', async () => {
  const { deps } = makeDeps();
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, () => handleSubmitReport(deps, auth(), payload()))
  );
  const ok = results.filter((r) => r.status === 'fulfilled');
  const refused = results.filter(
    (r) => r.status === 'rejected' && r.reason.code === 'resource-exhausted' &&
      r.reason.details.reason === 'user-limit'
  );
  expect(ok).toHaveLength(5);
  expect(refused).toHaveLength(3);
  expect((await db.collection('users/u1/reports').get()).size).toBe(5);
}, 60000);
