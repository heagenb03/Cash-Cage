const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isEntitlementActive,
  lookupProEntitlement,
  isValidAppUserId,
  lookupProEntitlementDetailed,
  checkWebhookAppUserId,
  webhookPreflight,
  isWebhookTestEvent,
  isFirestoreNotFound,
  transferIds,
  syncTiers,
} = require('../functions/lib/entitlement.js');

const NOW = new Date('2026-11-27T12:00:00Z');
const UID_A = 'aB3dE5gH7jK9mN1pQ3sT5vX7zA2c';
const UID_B = 'zZ3dE5gH7jK9mN1pQ3sT5vX7zA2c';
const pro = (p) => ({ entitlements: { pro: p } });

test('isEntitlementActive', async (t) => {
  const cases = [
    ['expires_date null', pro({ expires_date: null }), true],
    ['expires_date absent', pro({ purchase_date: '2026-01-01T00:00:00Z' }), true],
    ['future expiry', pro({ expires_date: '2026-12-01T00:00:00Z' }), true],
    ['past expiry, null grace', pro({ expires_date: '2026-11-01T00:00:00Z', grace_period_expires_date: null }), false],
    ['past expiry, future grace', pro({ expires_date: '2026-11-01T00:00:00Z', grace_period_expires_date: '2026-11-30T00:00:00Z' }), true],
    ['unparseable expiry', pro({ expires_date: 'not-a-date' }), false],
    ['other entitlement only', { entitlements: { other: { expires_date: null } } }, false],
    ['empty entitlements', { entitlements: {} }, false],
    ['empty object', {}, false],
    ['null', null, false],
    ['string', 'x', false],
  ];
  for (const [name, sub, expected] of cases) {
    await t.test(name, () => assert.equal(isEntitlementActive(sub, 'pro', NOW), expected));
  }
});

const respond = (status, body) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('lookupProEntitlement', async (t) => {
  await t.test('active, with correct URL and header', async () => {
    const fetchFn = async (url, init) => {
      assert.ok(url.endsWith('/v1/subscribers/abc%24RC'));
      assert.equal(init.headers.Authorization, 'Bearer k');
      return { ok: true, status: 200, json: async () => ({ subscriber: { entitlements: { pro: { expires_date: null } } } }) };
    };
    assert.equal(await lookupProEntitlement('abc$RC', 'k', NOW, fetchFn), true);
  });
  await t.test('no pro entitlement', async () => {
    assert.equal(await lookupProEntitlement('u', 'k', NOW, respond(200, { subscriber: { entitlements: {} } })), false);
  });
  await t.test('no subscriber', async () => {
    assert.equal(await lookupProEntitlement('u', 'k', NOW, respond(200, {})), null);
  });
  await t.test('unparseable JSON', async () => {
    const f = async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad'); } });
    assert.equal(await lookupProEntitlement('u', 'k', NOW, f), null);
  });
  for (const status of [429, 503]) {
    await t.test(`status ${status}`, async () => {
      assert.equal(await lookupProEntitlement('u', 'k', NOW, respond(status, {})), null);
    });
  }
  await t.test('fetch throws', async () => {
    const f = async () => { throw new Error('net'); };
    assert.equal(await lookupProEntitlement('u', 'k', NOW, f), null);
  });
});

test('isValidAppUserId', async (t) => {
  const cases = [
    ['firebase uid', 'aB3dE5gH7jK9mN1pQ3sT5vX7zA2c', true],
    ['128 chars', 'a'.repeat(128), true],
    ['129 chars', 'a'.repeat(129), false],
    ['anonymous', '$RCAnonymousID:abc123', false],
    ['slash', 'a/b', false],
    ['doc path', 'a/games/g', false],
    ['empty', '', false],
    ['non-string', 42, false],
  ];
  for (const [name, id, expected] of cases) {
    await t.test(name, () => assert.equal(isValidAppUserId(id), expected));
  }
});

test('lookupProEntitlementDetailed reports status and errors', async () => {
  const r503 = await lookupProEntitlementDetailed('u', 'k', NOW, respond(503, {}));
  assert.deepEqual({ active: r503.active, status: r503.status }, { active: null, status: 503 });
  const ok = await lookupProEntitlementDetailed('u', 'k', NOW, respond(200, { subscriber: pro({ expires_date: null }) }));
  assert.deepEqual({ active: ok.active, status: ok.status }, { active: true, status: 200 });
  const boom = new Error('network');
  const thrown = await lookupProEntitlementDetailed('u', 'k', NOW, async () => { throw boom; });
  assert.equal(thrown.active, null);
  assert.equal(thrown.status, null);
  assert.equal(thrown.error, boom);
});

test('checkWebhookAppUserId', () => {
  assert.equal(checkWebhookAppUserId(undefined).status, 400);
  assert.deepEqual(checkWebhookAppUserId('a/games/g').ok, false);
  assert.equal(checkWebhookAppUserId('a/games/g').status, 200);
  assert.equal(checkWebhookAppUserId('$RCAnonymousID:abc').status, 200);
  assert.deepEqual(checkWebhookAppUserId('aB3dE5gH7jK9mN1pQ3sT5vX7zA2c'), { ok: true, id: 'aB3dE5gH7jK9mN1pQ3sT5vX7zA2c' });
});

test('webhookPreflight', async (t) => {
  const UID = 'aB3dE5gH7jK9mN1pQ3sT5vX7zA2c';
  const unauthorized = {
    ok: false,
    status: 401,
    body: { error: 'Unauthorized' },
    warn: 'revenuecatWebhook: unauthorized request',
  };
  await t.test('401 without a token configured', () => {
    assert.deepEqual(webhookPreflight('secret', undefined, { event: {} }), unauthorized);
    assert.deepEqual(webhookPreflight('', '', { event: {} }), unauthorized);
  });
  await t.test('401 on wrong or missing header', () => {
    assert.deepEqual(webhookPreflight('nope', 'secret', { event: {} }), unauthorized);
    assert.deepEqual(webhookPreflight(undefined, 'secret', { event: {} }), unauthorized);
  });
  await t.test('401 on same-length wrong token, longer header, multibyte same string length', () => {
    assert.deepEqual(webhookPreflight('secrex', 'secret', { event: {} }), unauthorized);
    assert.deepEqual(webhookPreflight('secretX', 'secret', { event: {} }), unauthorized);
    assert.deepEqual(webhookPreflight('secreé', 'secret', { event: {} }), unauthorized);
  });
  await t.test('400 without event', () => {
    for (const body of [undefined, null, {}]) {
      assert.deepEqual(webhookPreflight('secret', 'secret', body), {
        ok: false,
        status: 400,
        body: { error: 'Missing event payload' },
      });
    }
  });
  await t.test("rejects a bad app_user_id with checkWebhookAppUserId's status and body", () => {
    for (const id of [undefined, 'a/games/g']) {
      const expected = checkWebhookAppUserId(id);
      assert.deepEqual(webhookPreflight('secret', 'secret', { event: { app_user_id: id } }), expected);
    }
  });
  await t.test('ok with id and eventType', () => {
    assert.deepEqual(
      webhookPreflight('secret', 'secret', { event: { app_user_id: UID, type: 'RENEWAL' } }),
      { ok: true, ids: [UID], eventType: 'RENEWAL' },
    );
    assert.equal(webhookPreflight('secret', 'secret', { event: { app_user_id: UID } }).eventType, '');
  });
  await t.test('TRANSFER uses transferred_from/to, no app_user_id needed', () => {
    assert.deepEqual(
      webhookPreflight('secret', 'secret', {
        event: { type: 'TRANSFER', transferred_from: [UID], transferred_to: ['$RCAnonymousID:a', UID_B] },
      }),
      { ok: true, ids: [UID, UID_B], eventType: 'TRANSFER' },
    );
  });
  await t.test('TRANSFER with no valid ids is a 200 ignore', () => {
    const r = webhookPreflight('secret', 'secret', {
      event: { type: 'TRANSFER', transferred_from: ['$RCAnonymousID:a'], transferred_to: [] },
    });
    assert.deepEqual(r, {
      ok: false,
      status: 200,
      body: { ignored: 'no valid transfer ids' },
      warn: 'revenuecatWebhook: TRANSFER with no valid app user ids',
    });
  });
  await t.test('TRANSFER still needs the token', () => {
    assert.equal(
      webhookPreflight('nope', 'secret', { event: { type: 'TRANSFER', transferred_to: [UID] } }).status,
      401,
    );
  });
});

test('transferIds', () => {
  assert.deepEqual(transferIds({ transferred_from: [UID_A], transferred_to: [UID_B] }), [UID_A, UID_B]);
  assert.deepEqual(
    transferIds({ transferred_from: [UID_A, '$RCAnonymousID:x'], transferred_to: [UID_A] }),
    [UID_A],
  );
  assert.deepEqual(transferIds({ transferred_from: 'nope', transferred_to: [42, null, 'a/b', UID_B] }), [UID_B]);
  assert.deepEqual(transferIds({}), []);
  assert.deepEqual(transferIds(null), []);
});

test('syncTiers', async (t) => {
  const L = (map) => async (id) => map[id];
  await t.test('writes each id from its own lookup', async () => {
    const writes = [];
    const r = await syncTiers(
      [UID_A, UID_B],
      L({ [UID_A]: { active: false, status: 200 }, [UID_B]: { active: true, status: 200 } }),
      async (id, tier) => { writes.push([id, tier]); return 'written'; },
    );
    assert.deepEqual(writes, [[UID_A, 'free'], [UID_B, 'pro']]);
    assert.deepEqual(r, {
      ok: true,
      results: [
        { id: UID_A, tier: 'free', outcome: 'written' },
        { id: UID_B, tier: 'pro', outcome: 'written' },
      ],
    });
  });
  await t.test('a failed lookup writes nothing', async () => {
    const writes = [];
    const r = await syncTiers(
      [UID_A, UID_B],
      L({ [UID_A]: { active: true, status: 200 }, [UID_B]: { active: null, status: 503 } }),
      async (id) => { writes.push(id); return 'written'; },
    );
    assert.deepEqual(writes, []);
    assert.deepEqual(r, { ok: false, failedId: UID_B, lookup: { active: null, status: 503 } });
  });
  await t.test('a missing user doc does not stop the others', async () => {
    const r = await syncTiers(
      [UID_A, UID_B],
      L({ [UID_A]: { active: false, status: 200 }, [UID_B]: { active: true, status: 200 } }),
      async (id) => (id === UID_A ? 'no-user-doc' : 'written'),
    );
    assert.deepEqual(r.results.map((x) => x.outcome), ['no-user-doc', 'written']);
  });
  await t.test('a write error propagates', async () => {
    const boom = new Error('firestore down');
    await assert.rejects(
      syncTiers([UID_A], L({ [UID_A]: { active: true, status: 200 } }), async () => { throw boom; }),
      boom,
    );
  });
});

test('isWebhookTestEvent matches exactly TEST', () => {
  assert.equal(isWebhookTestEvent('TEST'), true);
  for (const t of ['INITIAL_PURCHASE', '', 'test']) assert.equal(isWebhookTestEvent(t), false);
});

test('isFirestoreNotFound recognises gRPC 5 and not-found only', () => {
  assert.equal(isFirestoreNotFound({ code: 5 }), true);
  assert.equal(isFirestoreNotFound({ code: 'not-found' }), true);
  for (const e of [{ code: 7 }, new Error('x'), null, undefined]) assert.equal(isFirestoreNotFound(e), false);
});
