// These caps must equal the ones in functions/src/report.ts.
export const REPORT_TEXT_MAX = 2000;
export const REPORT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const REPORT_IMAGE_MAX_SIDE = 1600;
export const REPORT_JPEG_QUALITY = 0.7;

export type ReportType = 'bug' | 'feature';

export interface ReportDevice {
  appVersion: string;
  profile: string;
  platform: string;
  osVersion: string;
  model: string;
  currency: string;
}

export const REPORT_COPY = {
  offline: "Couldn't send. Check your connection and try again.",
  userLimit: "You've sent a few reports already. Try again later.",
  dailyLimit: 'Reports are paused for today. Try again tomorrow, or use Contact Support.',
  failed: "Couldn't send. Try again, or use Contact Support.",
  tooLarge: 'That image is too large to attach. Try a different screenshot.',
  successTitle: 'Thanks, we got it',
  replyLine: (email: string): string => `We may reply to ${email}`,
} as const;
