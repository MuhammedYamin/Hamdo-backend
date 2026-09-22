import type { EmailProvider, SendEmailOptions } from './types.js';
import { EmailError } from './types.js';
import { BrevoProvider } from './brevo.js';
import { SesProvider } from './ses.js';
import { ProviderRouter } from './router.js';

// ─────────────────────────────────────────────
// Provider factory
// ─────────────────────────────────────────────

const buildProvider = (name: string): EmailProvider => {
  switch (name.trim().toLowerCase()) {
    case 'brevo':
      return new BrevoProvider();
    case 'ses':
      return new SesProvider();
    default:
      throw new EmailError('PROVIDER_UNKNOWN', `Unknown email provider: ${name}`);
  }
};

/**
 * Read EMAIL_PROVIDERS (comma-separated, ordered) falling back to the
 * single EMAIL_PROVIDER env var. Order matters: first is primary.
 */
const resolveProviderNames = (): string[] => {
  const multi = process.env.EMAIL_PROVIDERS;
  if (multi && multi.trim().length > 0) {
    return multi.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  }
  const single = process.env.EMAIL_PROVIDER;
  if (single && single.trim().length > 0) return [single.trim()];
  throw new EmailError('CONFIG', 'Neither EMAIL_PROVIDERS nor EMAIL_PROVIDER is set');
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

/**
 * Convenience wrapper. Most callers should use this instead of the
 * router directly. Kept as a thin function so mocking in tests is easy.
 */
export const sendEmail = (options: SendEmailOptions): Promise<void> =>
  getEmailRouter().send(options);

export { ProviderRouter } from './router.js';
export type { EmailProvider, SendEmailOptions } from './types.js';
