import type { RenderedEmail } from '../types.js';
import { EmailError } from '../types.js';
import { escapeHtml, renderEmailLayout } from './shared.js';

// ─────────────────────────────────────────────
// Input
// ─────────────────────────────────────────────

export interface ResetPasswordInput {
  name: string | null;
  /** Absolute URL with a scheme. The auth service builds this as
   *  `${WEBSITE_URL}/reset-password?token=...`. Validated below. */
  resetUrl: string;
  expiresInMinutes: number;
}

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

/**
 * Require an absolute URL with a scheme. This closes the door on
 * `javascript:` and `data:` URIs ever reaching an href attribute, even
 * though the URL is server-generated today. Defense in depth — if a
 * future refactor ever pipes user input here, the guard already exists.
 *
 * Note: `javascript:alert(1)` has no `//` so it fails. `data:text/html,...`
 * also fails. `https://`, `http://`, `hamdoo://` all pass.
 */
const URL_REGEX = /^[a-z][a-z0-9+\-.]*:\/\//i;

const minutesLabel = (n: number): string => `${n} minute${n === 1 ? '' : 's'}`;

const sanitizeName = (raw: string | null): string =>
  typeof raw === 'string' ? raw.trim() : '';

// ─────────────────────────────────────────────
// Render
// ─────────────────────────────────────────────

export const renderResetPassword = (
  input: ResetPasswordInput
): RenderedEmail => {
  if (typeof input.resetUrl !== 'string' || !URL_REGEX.test(input.resetUrl)) {
    throw new EmailError(
      'INVALID_INPUT',
      'resetUrl must be an absolute URL with a scheme (https://, http://, hamdoo://)'
    );
  }
  if (
    !Number.isInteger(input.expiresInMinutes) ||
    input.expiresInMinutes <= 0
  ) {
    throw new EmailError(
      'INVALID_INPUT',
      'expiresInMinutes must be a positive integer'
    );
  }

  const name = sanitizeName(input.name);
  const expiry = minutesLabel(input.expiresInMinutes);

  // escapeHtml handles quotes, so the URL is safe inside href="..."
  // and safe when shown as visible text. `&` inside a query string
  // becomes `&amp;` in source, which HTML parsers resolve back to `&`
  // when the link is clicked — the URL the server receives is identical.
  const safeUrl = escapeHtml(input.resetUrl);

  const subject = 'Reset your Hamdoo password';

  const bodyHtml = `
<p style="margin:0 0 16px 0;">Hello${name.length > 0 ? ` ${escapeHtml(name)}` : ''},</p>
<p style="margin:0 0 24px 0;">We received a request to reset the password for your Hamdoo account. Click the button below to choose a new password.</p>
<div style="margin:0 0 24px 0;text-align:center;">
<a href="${safeUrl}" style="display:inline-block;padding:14px 28px;background:#0f766e;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:16px;">Reset password</a>
</div>
<p style="margin:0 0 16px 0;color:#71717a;font-size:14px;">This link expires in ${expiry}.</p>
<p style="margin:0 0 8px 0;color:#71717a;font-size:14px;">Or copy and paste this URL into your browser:</p>
<p style="margin:0 0 16px 0;word-break:break-all;font-size:12px;color:#71717a;font-family:'SF Mono',Consolas,Menlo,monospace;">${safeUrl}</p>
<p style="margin:0;color:#71717a;font-size:14px;">If you did not request a password reset, you can safely ignore this email. Your password will not be changed.</p>`;

  const html = renderEmailLayout({
    preheader: `Reset your Hamdoo password — link expires in ${expiry}`,
    bodyHtml,
  });

  const text = [
    `Hello${name.length > 0 ? ` ${name}` : ''},`,
    '',
    'We received a request to reset the password for your Hamdoo account. Open the link below to choose a new password.',
    '',
    input.resetUrl,
    '',
    `This link expires in ${expiry}.`,
    '',
    'If you did not request a password reset, you can safely ignore this email. Your password will not be changed.',
  ].join('\n');

  return { subject, html, text };
};
