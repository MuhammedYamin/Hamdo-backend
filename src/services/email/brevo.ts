import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { EmailProvider, SendEmailOptions } from './types.js';
import { EmailError } from './types.js';

/**
 * Brevo SMTP provider. Uses Nodemailer's SMTP transport directly — no
 * @getbrevo/brevo SDK needed for transactional email.
 *
 * The transporter is built once at construction time and reused. Nodemailer
 * pools SMTP connections internally; constructing a new transporter per
 * send would waste a TCP+TLS handshake per email.
 */
export class BrevoProvider implements EmailProvider {
  public readonly name = 'brevo';

  private readonly transporter: Transporter;
  private readonly from: string;

  constructor() {
    const host = process.env.BREVO_SMTP_HOST;
    const port = Number(process.env.BREVO_SMTP_PORT ?? '587');
    const user = process.env.BREVO_SMTP_USER;
    const pass = process.env.BREVO_SMTP_KEY;
    const from = process.env.EMAIL_FROM;

    if (!host || !user || !pass || !from) {
      throw new EmailError(
        'CONFIG',
        'Brevo provider missing required env vars (BREVO_SMTP_HOST, BREVO_SMTP_USER, BREVO_SMTP_KEY, EMAIL_FROM)'
      );
    }
    if (!Number.isFinite(port) || port <= 0) {
      throw new EmailError('CONFIG', `Invalid BREVO_SMTP_PORT: ${process.env.BREVO_SMTP_PORT}`);
    }

    this.from = from;
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,     // 465 = implicit TLS, 587 = STARTTLS
      auth: { user, pass },
      // Bounded timeouts so a hung SMTP server does not hang the request.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      // Prefer STARTTLS on 587; require it so we never send credentials in the clear.
      requireTLS: true,
    });
  }

  async send(options: SendEmailOptions): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: this.from,
        to: options.to,
        subject: options.subject,
        text: options.text,
        html: options.html,
      });
    } catch (err) {
      // Re-throw the raw error — the router classifies it. We do NOT wrap
      // here because the router needs the responseCode/code fields intact.
      throw err;
    }
  }

  async verify(): Promise<void> {
    try {
      await this.transporter.verify();
    } catch (err) {
      throw new EmailError('VERIFY_FAILED', `Brevo verify failed: ${(err as Error).message}`);
    }
  }
}
