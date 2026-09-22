import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { EmailProvider, SendEmailOptions } from './types.js';
import { EmailError } from './types.js';

/**
 * AWS SES SMTP provider. Uses SES's SMTP endpoint (not the API), so no
 * @aws-sdk/client-ses dependency is required — same Nodemailer transport
 * mechanism as Brevo, just different credentials.
 *
 * SES SMTP credentials are IAM-generated (Console → IAM → User → Create
 * SMTP credentials). They are NOT your AWS access key/secret.
 *
 * If the env vars are absent at construction time, this provider is
 * constructed in an "unavailable" state: verify() and send() both throw
 * CONFIG errors. The router will skip it. This lets you ship the failover
 * code today and enable SES later by just filling in the env vars.
 */
export class SesProvider implements EmailProvider {
  public readonly name = 'ses';

  private readonly transporter: Transporter | null;
  private readonly from: string;
  private readonly unavailableReason: string | null;

  constructor() {
    const host = process.env.AWS_SES_SMTP_HOST;
    const port = Number(process.env.AWS_SES_SMTP_PORT ?? '587');
    const user = process.env.AWS_SES_SMTP_USER;
    const pass = process.env.AWS_SES_SMTP_KEY;
    const from = process.env.AWS_SES_FROM ?? process.env.EMAIL_FROM;

    if (!host || !user || !pass || !from) {
      this.transporter = null;
      this.from = '';
      this.unavailableReason =
        'SES provider not configured (AWS_SES_SMTP_HOST/USER/KEY/FROM missing)';
      return;
    }

    this.unavailableReason = null;
    this.from = from;
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      requireTLS: true,
    });
  }

  async send(options: SendEmailOptions): Promise<void> {
    if (!this.transporter) {
      throw new EmailError('CONFIG', this.unavailableReason ?? 'SES unavailable');
    }
    await this.transporter.sendMail({
      from: this.from,
      to: options.to,
      subject: options.subject,
      text: options.text,
      html: options.html,
    });
  }

  async verify(): Promise<void> {
    if (!this.transporter) {
      throw new EmailError('CONFIG', this.unavailableReason ?? 'SES unavailable');
    }
    try {
      await this.transporter.verify();
    } catch (err) {
      throw new EmailError('VERIFY_FAILED', `SES verify failed: ${(err as Error).message}`);
    }
  }
}
