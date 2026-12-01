import { initializeApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { QA_PROJECT, QA_ACCOUNT_NAMES, assertNoEmulatorEnv } from './lock.mjs';

let cached = null;

/** Admin handles on the QA project via Application Default Credentials. */
export function getAdmin() {
  if (cached) return cached;
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error(
      'GOOGLE_APPLICATION_CREDENTIALS is set (it points at another project). Run with: ' +
        `env -u GOOGLE_APPLICATION_CREDENTIALS node tools/qa-account/qa.mjs <cmd> --account <${QA_ACCOUNT_NAMES.join('|')}> [args]`,
    );
  }
  assertNoEmulatorEnv(process.env);
  // The ADC user credential's quota project is another GCP project with Identity Toolkit off, so Auth
  // calls 403 there. Bill API quota to the QA project instead; the credential itself is unchanged.
  process.env.GOOGLE_CLOUD_QUOTA_PROJECT = QA_PROJECT;
  const app =
    getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: QA_PROJECT });
  cached = {
    auth: getAuth(app),
    db: getFirestore(app),
    projectId: app.options.projectId,
    FieldValue,
    Timestamp,
  };
  return cached;
}
