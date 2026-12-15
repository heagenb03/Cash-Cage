import * as nodemailer from 'nodemailer';
import { SUPPORT_EMAIL } from './report';
import type { MailMessage } from './report';
import type { SendMail } from './submitReport';

/**
 * Gmail SMTP sender. The transport is created inside the returned function so
 * REPORT_SMTP_PASSWORD (mounted by the function's `secrets` list) is read at
 * call time, not at module load.
 */
export function gmailSender(): SendMail {
  return async (msg: MailMessage) => {
    const transport = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: SUPPORT_EMAIL, pass: process.env.REPORT_SMTP_PASSWORD },
      // nodemailer's defaults (2 min connect, 10 min socket) outlast the 60 s function
      // timeout; a hung session must fail inside it so the caller can mark emailFailed.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    await transport.sendMail(msg);
  };
}
