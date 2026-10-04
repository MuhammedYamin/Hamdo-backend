import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { EmailProvider, SendEmailOptions } from './types.js';
import { EmailError } from './types.js';
import { BrevoProvider } from './brevo.js';
import { SesProvider } from './ses.js';
import { ProviderRouter } from './router.js';

// ─────────────────────────────────────────────
// Null — no-op provider for tests
// ─────────────────────────────────────────────

class NullProvider implements EmailProvider {
  public readonly name = 'null';
  async send(_options: SendEmailOptions): Promise<void> {}
  async verify(): Promise<void> {}
}

// ─────────────────────────────────────────────
// Ethereal — fake SMTP for development
//
// Nodemailer's own test service. Accounts created on the fly.
// Nothing reaches real inboxes. Every send logs a preview URL —
// open it in the browser to see the exact HTML the user would get.
// ─────────────────────────────────────────────

class EtherealProvider implements EmailProvider {
  public readonly name = 'ethereal';

  private transporter: Transporter | null = null;
  private readonly from = process.env.EMAIL_FROM ?? 'Hamdoo Dev <dev@hamdooapp.local>';
  private initPromise: Promise<void> | null = null;

  private async init(): Promise<void> {
    if (this.transporter) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const account = await nodemailer.createTestAccount();
        this.transporter = nodemailer.createTransport({
          host: account.smtp.host,
          port: account.smtp.port,
          secure: account.smtp.secure,
          auth: { user: account.user, pass: account.pass },
        });
        console.log(`[email:ethereal] Account ready — ${account.user}`);
      })();
    }
    return this.initPromise;
  }

  async send(options: SendEmailOptions): Promise<void> {
    await this.init();
    if (!this.transporter) {
      throw new EmailError('CONFIG', 'Ethereal not initialised');
    }
    const info = await this.transporter.sendMail({
      from: this.from,
      to: options.to,
      subject: options.subject,
      text: options.text,
      html: options.html,
    });
    const preview = nodemailer.getTestMessageUrl(info);
    console.log(`[email:ethereal] → ${options.to} | preview: ${preview}`);
  }

  async verify(): Promise<void> {
    await this.init();
    if (!this.transporter) {
      throw new EmailError('VERIFY_FAILED', 'Ethereal not initialised');
    }
    await this.transporter.verify();
  }
}

// ─────────────────────────────────────────────
// Provider factory
// ─────────────────────────────────────────────

const buildProvider = (name: string): EmailProvider => {
  switch (name.trim().toLowerCase()) {
    case 'brevo':     return new BrevoProvider();
    case 'ses':       return new SesProvider();
    case 'ethereal':  return new EtherealProvider();
    case 'null':      return new NullProvider();
    default:
      throw new EmailError('PROVIDER_UNKNOWN', `Unknown email provider: ${name}`);
  }
};

/**
 * Read EMAIL_PROVIDERS (plural, comma-separated) or fall back to
 * EMAIL_PROVIDER (singular). Both are split on comma — so a singular
 * var with comma values still works. Order is preserved: first = primary.
 */
const resolveProviderNames = (): string[] => {
  const raw = process.env.EMAIL_PROVIDERS ?? process.env.EMAIL_PROVIDER;
  if (!raw || raw.trim().length === 0) {
    throw new EmailError(
      'CONFIG',
      'Neither EMAIL_PROVIDERS nor EMAIL_PROVIDER is set'
    );
  }
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
};

// ─────────────────────────────────────────────
// Singleton
// ─────────────────────────────────────────────

let routerInstance: ProviderRouter | null = null;

export const getEmailRouter = (): ProviderRouter => {
  if (routerInstance) return routerInstance;
  const names = resolveProviderNames();
  const providers = names.map(buildProvider);
  routerInstance = new ProviderRouter(providers);
  return routerInstance;
};

export const sendEmail = (options: SendEmailOptions): Promise<void> =>
  getEmailRouter().send(options);

export { ProviderRouter } from './router.js';
export type { EmailProvider, SendEmailOptions } from './types.js';
