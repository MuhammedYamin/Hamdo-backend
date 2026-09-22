import type { RenderedEmail } from '../types.js';
import { EmailError } from '../types.js';
import { escapeHtml, renderEmailLayout } from './shared.js';

// ─────────────────────────────────────────────
// Input
// ─────────────────────────────────────────────

export interface VerifyEmailInput {
  /** Display name. Null/empty is valid — Google may not return one, and
   *  new signups might not have set it yet. Greeting falls back to a
   *  name-less form. */
  name: string | null;
  /** 6-digit code from generateOTP(). Validated below. */
  otp: string;
  /** Minutes until the code expires. Matches the DB `emailVerificationExpires`. */
  expiresInMinutes: number;
}

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

/** Strict 6-digit check. Anything else is a programmer error — the OTP
 *  generator only ever produces 6 digits, so we fail loudly rather than
 *  send a broken verification email the user cannot succeed against. */
const OTP_REGEX = /^\d{6}$/;

const minutesLabel = (n: number): string => `${n} minute${n === 1 ? '' : 's'}`;

/** Coerce null/undefined to "". Callers may pass `user.name` directly
 *  without pre-checking, and Prisma returns null for absent columns. */
const sanitizeName = (raw: string | null): string =>
  typeof raw === 'string' ? raw.trim() : '';

// ─────────────────────────────────────────────
// Render
// ─────────────────────────────────────────────

export const renderVerifyEmail = (input: VerifyEmailInput): RenderedEmail => {
  if (!OTP_REGEX.test(input.otp)) {
    throw new EmailError('INVALID_INPUT', 'OTP must be exactly 6 digits');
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

  // Subject is hardcoded and deliberately does NOT contain the OTP.
  // Subject lines are logged in mail relays, shown on lock screens, and
  // indexed by monitoring tools — the code belongs in the body only.
  const subject = 'Your Hamdoo verification code';

  const bodyHtml = `
<p style="margin:0 0 16px 0;">Hello${name.length > 0 ? ` ${escapeHtml(name)}` : ''},</p>
<p style="margin:0 0 24px 0;">Please verify your email to unlock likes, bookmarks, and other Hamdoo features.</p>
<p style="margin:0 0 8px 0;font-size:12px;color:#71717a;text-transform:uppercase;letter-spacing:0.6px;font-weight:600;">Your verification code</p>
<div style="margin:0 0 24px 0;padding:20px 16px;background:#f4f4f5;border-radius:8px;text-align:center;">
<div style="font-family:'SF Mono',Consolas,Menlo,monospace;font-size:32px;font-weight:700;color:#0f766e;letter-spacing:8px;">${input.otp}</div>
</div>
<p style="margin:0 0 16px 0;color:#71717a;font-size:14px;">This code expires in ${expiry}.</p>
<p style="margin:0;color:#71717a;font-size:14px;">If you did not create a Hamdoo account, you can safely ignore this email.</p>`;

  const html = renderEmailLayout({
    // Preheader is generic (no OTP) — iOS lock screen shows preview text
    // alongside the subject, and we keep secrets out of lock-screen
    // surface for the same reason we keep them out of the subject.
    preheader: `Verify your email — code expires in ${expiry}`,
    bodyHtml,
  });

  // Plaintext fallback. Some clients block HTML, some users prefer it,
  // and every transactional email should have one for deliverability.
  // The OTP is repeated raw here — it's the whole point of the email.
  const text = [
    `Hello${name.length > 0 ? ` ${name}` : ''},`,
    '',
    'Please verify your email to unlock likes, bookmarks, and other Hamdoo features.',
    '',
    `Your verification code: ${input.otp}`,
    '',
    `This code expires in ${expiry}.`,
    '',
    'If you did not create a Hamdoo account, you can safely ignore this email.',
  ].join('\n');

  return { subject, html, text };
};
