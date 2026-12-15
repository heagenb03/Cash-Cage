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
    });
    await transport.sendMail(msg);
  };
}
