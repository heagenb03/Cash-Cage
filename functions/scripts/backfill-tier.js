'use strict';
// One-off correction of /users/{uid}.tier from RevenueCat. Dry run by default.
// Usage: RC_SECRET=<key> node functions/scripts/backfill-tier.js [--write] [--uid <id> ...]
// Prints counts only; never prints a uid.
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { lookupProEntitlement } = require('../lib/entitlement.js');

async function main() {
  const secret = process.env.RC_SECRET;
  if (!secret) {
    console.error('Usage: RC_SECRET=<key> node functions/scripts/backfill-tier.js [--write] [--uid <id> ...]');
    return 2;
  }
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const extra = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--uid' && args[i + 1]) extra.push(args[++i]);
  }

  initializeApp({ projectId: 'cashcage-app' });
  const db = getFirestore();
  const snap = await db.collection('users').where('proSince', '!=', null).get();
  const uids = new Set(snap.docs.map((d) => d.id));
  for (const u of extra) uids.add(u);

  const c = { pro: 0, free: 0, failed: 0, missing: 0, error: 0, changed: 0, unchanged: 0 };
  for (const uid of uids) {
    const isPro = await lookupProEntitlement(uid, secret, new Date());
    if (isPro === null) { c.failed++; continue; }
    const tier = isPro ? 'pro' : 'free';
    if (isPro) c.pro++; else c.free++;
    try {
      const ref = db.collection('users').doc(uid);
      const doc = await ref.get();
      if (!doc.exists) { c.missing++; continue; }
      if (doc.get('tier') === tier) { c.unchanged++; continue; }
      if (write) await ref.update({ tier, tierUpdatedAt: FieldValue.serverTimestamp() });
      c.changed++;
    } catch (e) {
      c.error++;
      console.error('doc error:', (e && e.code) || 'unknown');
    }
  }
  console.log(
    `targets=${uids.size} pro=${c.pro} free=${c.free} lookup-failed=${c.failed} missing=${c.missing} ` +
    `error=${c.error} changed=${c.changed} unchanged=${c.unchanged} mode=${write ? 'write' : 'dry-run'}`
  );
  return c.failed > 0 || c.missing > 0 || c.error > 0 ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error('backfill failed:', (e && e.code) || 'unknown error');
    process.exit(1);
  }
);
