import { HttpsError } from 'firebase-functions/v2/https';

// Enforce params (one per callable, so they flip separately): APPCHECK_ENFORCE_SUBMIT_REPORT and
// APPCHECK_ENFORCE_DELETE_USER_DATA. To flip one, set it to true in functions/.env and deploy only that function.
export const APPCHECK_REFUSED_MESSAGE =
  "This version of Cash Cage can't be verified. Update Cash Cage from the App Store and try again.";

const MAX_FIELD_LENGTH = 32;

export interface ClientVersionFields {
  appVersion: string | null;
  platform: string | null;
}

function shortString(v: unknown): string | null {
  return typeof v === 'string' && v.length <= MAX_FIELD_LENGTH ? v : null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
}

/** Self-reported by the client, for logs only; no decision reads these. */
export function clientVersionFields(data: unknown): ClientVersionFields {
  const top = asRecord(data);
  const device = asRecord(top?.device);
  return {
    appVersion: shortString(top?.appVersion) ?? shortString(device?.appVersion),
    platform: shortString(top?.platform) ?? shortString(device?.platform),
  };
}

export interface AppCheckGateContext {
  fn: 'submitReport' | 'deleteUserData';
  app: unknown;
  data: unknown;
  enforce: boolean;
  log: (msg: string, fields: Record<string, unknown>) => void;
}

export function appCheckGate(ctx: AppCheckGateContext): void {
  const { appVersion, platform } = clientVersionFields(ctx.data);
  ctx.log('appcheck', {
    fn: ctx.fn,
    app: ctx.app ? 'VALID' : 'NOT_VALID',
    appVersion,
    platform,
    enforce: ctx.enforce,
  });
  if (ctx.enforce && !ctx.app) {
    throw new HttpsError('failed-precondition', APPCHECK_REFUSED_MESSAGE);
  }
}
