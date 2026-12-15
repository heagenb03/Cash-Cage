/**
 * Pure logic for the in-app bug report / feature request callable: payload
 * validation, tier description and email building. No Firebase imports.
 */

export const REPORT_TEXT_MAX = 2000;
export const REPORT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const REPORT_USER_LIMIT = 5;
export const REPORT_USER_WINDOW_MS = 60 * 60 * 1000;
export const REPORT_DAILY_LIMIT = 50;
export const SUPPORT_EMAIL = 'cashcageapp@gmail.com';

const DEVICE_FIELD_MAX = 100;
const SUBJECT_TEXT_MAX = 60;

export type ReportType = 'bug' | 'feature';

export interface ReportDevice {
  appVersion: string;
  profile: string;
  platform: string;
  osVersion: string;
  model: string;
  currency: string;
}

export interface ReportPayload {
  type: ReportType;
  text: string;
  device: ReportDevice;
  screenshot?: string;
}

const DEVICE_KEYS: Array<keyof ReportDevice> = [
  'appVersion',
  'profile',
  'platform',
  'osVersion',
  'model',
  'currency',
];

export type ValidationResult =
  | {ok: true; payload: ReportPayload; imageBytes: Buffer | null}
  | {ok: false; message: string};

const fail = (message: string): ValidationResult => ({ok: false, message});

function decodeJpeg(s: string): Buffer | null {
  if (s.length === 0 || s.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  const buf = Buffer.from(s, 'base64');
  if (buf.length < 3 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
    return null;
  }
  return buf;
}

export function validateReportPayload(data: unknown): ValidationResult {
  if (typeof data !== 'object' || data === null) return fail('Invalid report.');
  const d = data as Record<string, unknown>;

  if (d.type !== 'bug' && d.type !== 'feature') return fail('Invalid report type.');
  if (typeof d.text !== 'string') return fail('Report text is required.');
  const text = d.text.trim();
  if (text.length === 0) return fail('Report text is required.');
  if (text.length > REPORT_TEXT_MAX) return fail('Report text is too long.');

  if (typeof d.device !== 'object' || d.device === null) return fail('Device info is required.');
  const rawDevice = d.device as Record<string, unknown>;
  const device = {} as ReportDevice;
  for (const key of DEVICE_KEYS) {
    const v = rawDevice[key];
    if (typeof v !== 'string' || v.length > DEVICE_FIELD_MAX) {
      return fail('Invalid device info.');
    }
    device[key] = v;
  }

  const payload: ReportPayload = {type: d.type, text, device};
  let imageBytes: Buffer | null = null;
  if (d.screenshot !== undefined) {
    if (typeof d.screenshot !== 'string') return fail('Invalid screenshot.');
    // Cheap upper bound before decoding: base64 is ~4/3 of the byte size.
    if (d.screenshot.length > Math.ceil((REPORT_IMAGE_MAX_BYTES * 4) / 3) + 4) {
      return fail('Screenshot is too large.');
    }
    imageBytes = decodeJpeg(d.screenshot);
    if (imageBytes === null) return fail('Invalid screenshot.');
    if (imageBytes.length > REPORT_IMAGE_MAX_BYTES) return fail('Screenshot is too large.');
    payload.screenshot = d.screenshot;
  }
  return {ok: true, payload, imageBytes};
}

export function describeTier(
  userDoc:
    | {tier?: unknown; trialEndsAt?: {toDate(): Date} | Date | null}
    | undefined,
  now: Date
): string {
  if (!userDoc) return 'unknown';
  if (userDoc.tier === 'pro') return 'pro';
  if (userDoc.tier !== 'free') return 'unknown';
  const t = userDoc.trialEndsAt;
  const end = t instanceof Date ? t : t && typeof t.toDate === 'function' ? t.toDate() : null;
  if (end && end.getTime() > now.getTime()) {
    return `trial until ${utcDayKey(end)}`;
  }
  return 'free';
}

export interface MailMessage {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  attachments: Array<{filename: string; content: Buffer; contentType: string}>;
}

export function buildReportEmail(input: {
  reportId: string;
  uid: string;
  email: string | null;
  tierLabel: string;
  payload: ReportPayload;
  createdAt: Date;
  imageBytes: Buffer | null;
}): MailMessage {
  const {payload, imageBytes} = input;
  const flat = payload.text.replace(/\s+/g, ' ').trim();
  const snippet =
    flat.length > SUBJECT_TEXT_MAX ? flat.slice(0, SUBJECT_TEXT_MAX) + '…' : flat;
  const d = payload.device;
  const text = [
    payload.text,
    '',
    '---',
    `Type: ${payload.type}`,
    `Report ID: ${input.reportId}`,
    `User ID: ${input.uid}`,
    `Email: ${input.email ?? '(none)'}`,
    `Tier: ${input.tierLabel}`,
    `Time: ${input.createdAt.toISOString()}`,
    `App version: ${d.appVersion}`,
    `Build profile: ${d.profile}`,
    `Platform: ${d.platform}`,
    `OS version: ${d.osVersion}`,
    `Device model: ${d.model}`,
    `Currency: ${d.currency}`,
  ].join('\n');

  const msg: MailMessage = {
    from: SUPPORT_EMAIL,
    to: SUPPORT_EMAIL,
    subject: `[Cash Cage ${payload.type}] ${snippet}`,
    text,
    attachments: imageBytes
      ? [{filename: 'screenshot.jpg', content: imageBytes, contentType: 'image/jpeg'}]
      : [],
  };
  if (input.email) msg.replyTo = input.email;
  return msg;
}

export function utcDayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}
