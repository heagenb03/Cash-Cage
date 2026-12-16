import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import * as admin from 'firebase-admin';
import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  REPORT_DAILY_LIMIT,
  REPORT_USER_LIMIT,
  REPORT_USER_WINDOW_MS,
  buildReportEmail,
  describeTier,
  utcDayKey,
  validateReportPayload,
} from './report';
import type { MailMessage, ReportDevice, ReportType } from './report';
import { gmailSender } from './mailer';
import { appCheckGate } from './appCheckGate';
import { defineBoolean } from 'firebase-functions/params';

export type SendMail = (msg: MailMessage) => Promise<void>;

export interface ReportRecord {
  type: ReportType;
  text: string;
  device: ReportDevice;
  tier: string;
  hasScreenshot: boolean;
  createdAt: Timestamp;
}

export type ReserveResult =
  | { reportId: string }
  | { refused: 'user-limit' | 'daily-limit' };

/**
 * Checks both limits and writes the record + bumps the day counter in one
 * transaction, so concurrent calls cannot jointly exceed a limit. The record
 * is written BEFORE the email is sent, so a failed send still counts.
 */
export async function reserveReport(
  db: Firestore,
  uid: string,
  record: Omit<ReportRecord, 'createdAt'>,
  now: Date
): Promise<ReserveResult> {
  const reports = db.collection(`users/${uid}/reports`);
  const statsRef = db.doc(`reportStats/${utcDayKey(now)}`);
  const windowStart = Timestamp.fromDate(new Date(now.getTime() - REPORT_USER_WINDOW_MS));
  const ref = reports.doc();

  return db.runTransaction(
    async (tx): Promise<ReserveResult> => {
      const recent = await tx.get(reports.where('createdAt', '>', windowStart));
      const stats = await tx.get(statsRef);
      if (recent.size >= REPORT_USER_LIMIT) return { refused: 'user-limit' };
      const count = (stats.data()?.count as number | undefined) ?? 0;
      if (count >= REPORT_DAILY_LIMIT) return { refused: 'daily-limit' };
      tx.create(ref, { ...record, createdAt: Timestamp.fromDate(now) });
      tx.set(statsRef, { count: FieldValue.increment(1) }, { merge: true });
      return { reportId: ref.id };
    },
    { maxAttempts: 20 }
  );
}

export async function handleSubmitReport(
  deps: { db: Firestore; sendMail: SendMail; now: () => Date },
  auth: { uid: string; email: string | null } | undefined,
  data: unknown
): Promise<{ reportId: string }> {
  if (!auth) throw new HttpsError('unauthenticated', 'Must be signed in.');
  const v = validateReportPayload(data);
  if (!v.ok) throw new HttpsError('invalid-argument', v.message);

  const now = deps.now();
  const userSnap = await deps.db.doc(`users/${auth.uid}`).get();
  const tier = describeTier(userSnap.data(), now);
  const { payload, imageBytes } = v;

  const reserved = await reserveReport(
    deps.db,
    auth.uid,
    {
      type: payload.type,
      text: payload.text,
      device: payload.device,
      tier,
      hasScreenshot: imageBytes !== null,
    },
    now
  );
  if ('refused' in reserved) {
    throw new HttpsError('resource-exhausted', 'Too many reports. Try again later.', {
      reason: reserved.refused,
    });
  }

  const msg = buildReportEmail({
    reportId: reserved.reportId,
    uid: auth.uid,
    email: auth.email,
    tierLabel: tier,
    payload,
    createdAt: now,
    imageBytes,
  });
  try {
    await deps.sendMail(msg);
  } catch (err) {
    logger.error('submitReport: email failed', err);
    try {
      await deps.db
        .doc(`users/${auth.uid}/reports/${reserved.reportId}`)
        .update({ emailFailed: true });
    } catch (updateErr) {
      logger.error('submitReport: could not flag emailFailed', updateErr);
    }
    throw new HttpsError('internal', 'Could not send the report.');
  }
  return { reportId: reserved.reportId };
}

const enforceSubmitReport = defineBoolean('APPCHECK_ENFORCE_SUBMIT_REPORT', { default: false });

// The secret MUST be declared here or firebase-functions v2 never mounts it
// into process.env (bug-355).
export const submitReport = onCall({ secrets: ['REPORT_SMTP_PASSWORD'] }, (req) => {
  // Unauthenticated calls are refused by handleSubmitReport; the gate runs only for signed-in calls.
  if (req.auth) {
    appCheckGate({ fn: 'submitReport', app: req.app, data: req.data, enforce: enforceSubmitReport.value(), log: logger.info });
  }
  return handleSubmitReport(
    { db: admin.firestore(), sendMail: gmailSender(), now: () => new Date() },
    req.auth ? { uid: req.auth.uid, email: req.auth.token.email ?? null } : undefined,
    req.data
  );
});
