import { UsageError } from './lock.mjs';

// /config/app holds the app's minimum version (frontend/services/minVersion.ts reads it; the gate fails open on a
// missing doc). It is project-wide, so this command takes no --account. Any value set here blocks every build
// below it that has the gate (2.1.1 and later).
const SEMVER = /^\d+\.\d+\.\d+$/;

/** Parse the one argument of `qa.mjs config`. Throws UsageError before anything connects. */
export function parseConfigArg(arg) {
  if (arg === 'show') return { action: 'show' };
  if (arg === 'delete') return { action: 'delete' };
  if (typeof arg === 'string' && SEMVER.test(arg)) return { action: 'set', minVersion: arg };
  throw new UsageError(`usage: qa.mjs config <show|delete|X.Y.Z> (got "${arg}")`);
}

/** Apply a parsed config action to /config/app and return the doc as it stands afterwards. */
export async function runConfig(db, parsed) {
  const ref = db.collection('config').doc('app');
  if (parsed.action === 'delete') await ref.delete();
  if (parsed.action === 'set') await ref.set({ minVersion: parsed.minVersion });
  const snap = await ref.get();
  return { configApp: snap.exists ? snap.data() : null };
}
