import { initializeApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { assertNoEmulatorEnv } from '../../qa-account/lib/lock.mjs';

export const PROJECT_ID = 'cashcage-app';

let cached = null;

/** Read-only use: callers only read. Returns the Firestore handle on the prod project (ADC). */
export function getReadOnlyDb() {
  if (cached) return cached;
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error(
      'GOOGLE_APPLICATION_CREDENTIALS is set (it points at another project). Run with: ' +
        'env -u GOOGLE_APPLICATION_CREDENTIALS node tools/metrics/firestore.mjs <cmd>',
    );
  }
  assertNoEmulatorEnv(process.env);
  process.env.GOOGLE_CLOUD_QUOTA_PROJECT = PROJECT_ID;
  const app =
    getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
  cached = getFirestore(app);
  return cached;
}
