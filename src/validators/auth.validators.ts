import { z } from 'zod';

// ═══════════════════════════════════════════════════════════════
// Primitives
// ═══════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────
// Email
// ─────────────────────────────────────────────

const emailField = z
  .string('Email must be a string')
  .trim()
  .toLowerCase()
  .min(1, 'Email is required')
  .max(254, 'Email must be 254 characters or fewer')
  .pipe(z.email('Invalid email address'));

// ─────────────────────────────────────────────
// Password
// ─────────────────────────────────────────────

const passwordField = z
  .string('Password must be a string')
  .min(8, 'Password must be at least 8 characters')
  .refine((v) => /\S/.test(v), 'Password cannot be entirely whitespace')
  .refine(
    (v) => Buffer.byteLength(v, 'utf8') <= 72,
    'Password must not exceed 72 bytes'
  );

// ─────────────────────────────────────────────
// Name
// ─────────────────────────────────────────────

const nameField = z
  .string('Name must be a string')
  .trim()
  .min(1, 'Name is required')
  .max(100, 'Name must be 100 characters or fewer')
  .refine(
    (v) => !/[\u0000-\u001f\u007f]/.test(v),
    'Name contains invalid characters'
  );

// ─────────────────────────────────────────────
// Gender
// ─────────────────────────────────────────────

const genderField = z.enum(['male', 'female', 'other'], {
  message: 'Gender must be one of: male, female, other',
});

// ─────────────────────────────────────────────
// Date of birth
//
// Client format: DD-MM-YYYY (Indian convention)
// Stored format:  YYYY-MM-DD (ISO 8601, sortable, timezone-free)
//
// Why the split:
//   - DD-MM-YYYY is what Indian users expect to type and read.
//   - ISO YYYY-MM-DD sorts lexicographically identically to
//     chronologically, so future queries like "born between 1995 and
//     2000" work without date functions. DD-MM-YYYY sorts WRONG
//     ("31-12-1999" comes before "01-01-2000" alphabetically).
//   - The transform is a pure function: same input always produces the
//     same output. The controller receives ISO and stores it as-is.
//   - The response serializer (later file) converts ISO → DD-MM-YYYY
//     for the client, so users only ever see one format.
//
// Validation stages:
//   1. Regex: exact DD-MM-YYYY structure (rejects "1995-01-15" and
//      "1-1-1995" — one-digit day/month is not accepted).
//   2. Transform:
//      a. Parse day/month/year.
//      b. Construct UTC Date. Using UTC (not local) is essential —
//         the server's timezone must never influence validity.
//      c. Round-trip check: getUTCFullYear/Month/Date must match the
//         input. This is how we catch Feb 30, Apr 31, etc. — JS Date
//         silently rolls them over instead of failing.
//      d. Age range: 13 minimum (COPPA floor), 120 maximum (sanity).
//      e. Return padded ISO string.
// ─────────────────────────────────────────────

const dobField = z
  .string('Date of birth must be a string')
  .regex(/^\d{2}-\d{2}-\d{4}$/, 'Date of birth must be in DD-MM-YYYY format')
  .transform((v, ctx) => {
    const parts = v.split('-');
    const dayStr = parts[0];
    const monthStr = parts[1];
    const yearStr = parts[2];

    if (!dayStr || !monthStr || !yearStr) {
      ctx.addIssue({
        code: 'custom',
        message: 'Date of birth must be in DD-MM-YYYY format',
      });
      return z.NEVER;
    }

    const day = Number(dayStr);
    const month = Number(monthStr);
    const year = Number(yearStr);

    // Calendar validity via UTC round-trip.
    // Example: '30-02-1995' → new Date(Date.UTC(1995, 1, 30)) → Mar 2 1995
    // → getUTCMonth() returns 2, but we expect 1 → mismatch → rejected.
    const d = new Date(Date.UTC(year, month - 1, day));
    if (
      d.getUTCFullYear() !== year ||
      d.getUTCMonth() !== month - 1 ||
      d.getUTCDate() !== day
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Date of birth is not a valid calendar date',
      });
      return z.NEVER;
    }

    // Age range.
    const ageYears =
      (Date.now() - d.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    if (ageYears < 13 || ageYears > 120) {
      ctx.addIssue({
        code: 'custom',
        message:
          'You must be at least 13 years old and the date must be realistic',
      });
      return z.NEVER;
    }

    // Return ISO YYYY-MM-DD for storage.
    const isoYear = year.toString().padStart(4, '0');
    const isoMonth = month.toString().padStart(2, '0');
    const isoDay = day.toString().padStart(2, '0');
    return `${isoYear}-${isoMonth}-${isoDay}`;
  });

// ─────────────────────────────────────────────
// Phone — international, E.164 normalized
//
// Wire format: any reasonable user input. Spaces, hyphens, parens, dots
// all allowed for readability: "+971 50 123 4567", "(555) 123-4567".
//
// Stored format: E.164 when a country code is present ("+971501234567"),
// digits-only when it isn't ("5551234567"). We never guess the country
// code — that's worse than leaving it absent.
//
// Why E.164 at storage:
//   - Single canonical form. Reading code never has to strip formatting.
//   - What Twilio, Stripe, and every SMS provider accept natively.
//   - Comparable — "+91 98765 43210" and "+919876543210" are the same
//     person; we want them to be the same row.
//
// Why no libphonenumber:
//   Phone is a contact field today, not an auth factor. Full library
//   validation (country-specific digit counts, mobile prefix rules)
//   rejects valid inputs from countries we haven't tested against.
//   Structural validation catches typos and garbage; the user fixes
//   anything else via PATCH /api/auth/me. When phone becomes an auth
//   factor (SMS OTP), we add libphonenumber-js.
//
// Range rationale:
//   - 8 digits: shortest real E.164 numbers (Singapore, some small states)
//   - 15 digits: E.164 maximum, and no country issues longer
//   - 25-char input cap: "+971 (0) 50 123 4567" is 21 chars; buffer to 25
// ─────────────────────────────────────────────

const PHONE_MAX_INPUT_LEN = 25;
const PHONE_FORMATTING_CHARS = /[\s\-().]/g;
const PHONE_NORMALIZED_PATTERN = /^\+?\d{8,15}$/;

/**
 * Shared normalizer. Strips formatting, validates structure, returns
 * canonical form. Used by both the required and optional variants so
 * there is exactly one place where phone rules live.
 *
 * Returns null on failure — callers decide how to surface that as a
 * Zod issue (required vs. optional context differ).
 */
const normalizePhone = (raw: string): string | null => {
  if (raw.length > PHONE_MAX_INPUT_LEN) return null;
  const stripped = raw.replace(PHONE_FORMATTING_CHARS, '');
  if (!PHONE_NORMALIZED_PATTERN.test(stripped)) return null;
  return stripped;
};

const PHONE_FORMAT_HELP =
  'Phone must be a valid international number (8–15 digits, optional leading +)';

const phoneFieldRequired = z
  .string('Phone must be a string')
  .trim()
  .min(1, 'Phone number is required')
  .transform((v, ctx) => {
    const normalized = normalizePhone(v);
    if (normalized === null) {
      ctx.addIssue({ code: 'custom', message: PHONE_FORMAT_HELP });
      return z.NEVER;
    }
    return normalized;
  });

const phoneFieldOptional = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === null || v === undefined) return undefined;
    const t = v.trim();
    if (t === '') return undefined;
    const normalized = normalizePhone(t);
    if (normalized === null) {
      ctx.addIssue({ code: 'custom', message: PHONE_FORMAT_HELP });
      return z.NEVER;
    }
    return normalized;
  });
// ─────────────────────────────────────────────
// Turnstile token
// ─────────────────────────────────────────────

const turnstileField = z
  .string('Turnstile token must be a string')
  .min(1, 'Turnstile token is required')
  .max(4096, 'Turnstile token is too long');

// ─────────────────────────────────────────────
// OTP
// ─────────────────────────────────────────────

const otpField = z
  .string('OTP must be a string')
  .regex(/^\d{6}$/, 'OTP must be exactly 6 digits');

// ─────────────────────────────────────────────
// Password reset token
// ─────────────────────────────────────────────

const resetTokenField = z
  .string('Reset token must be a string')
  .regex(/^[0-9a-f]{64}$/, 'Invalid reset token');

// ─────────────────────────────────────────────
// Google ID token
// ─────────────────────────────────────────────

const googleIdTokenField = z
  .string('Google ID token must be a string')
  .min(1, 'Google ID token is required')
  .max(4096, 'Google ID token is too long');

// ═══════════════════════════════════════════════════════════════
// Route schemas
// ═══════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────
// POST /api/auth/register
//
// Custom email/password registration.
//   Required: email, password, name, phone, turnstile
//   Optional: gender, dob
//   Wire format for dob: DD-MM-YYYY (transformed to ISO internally)
// ─────────────────────────────────────────────

export const registerSchema = z.object({
  email: emailField,
  password: passwordField,
  name: nameField,
  phone: phoneFieldRequired,
  gender: genderField.optional(),
  dob: dobField.optional(),
  turnstileToken: turnstileField,
});

// ─────────────────────────────────────────────
// POST /api/auth/login
// ─────────────────────────────────────────────

export const loginSchema = z.object({
  email: emailField,
  password: z
    .string('Password must be a string')
    .min(1, 'Password is required')
    .max(200, 'Password is too long'),
  turnstileToken: turnstileField,
});

// ─────────────────────────────────────────────
// POST /api/auth/verify-email
// ─────────────────────────────────────────────

export const verifyEmailSchema = z.object({
  otp: otpField,
});

// ─────────────────────────────────────────────
// POST /api/auth/resend-verification
// ─────────────────────────────────────────────

export const resendVerificationSchema = z.object({});

// ─────────────────────────────────────────────
// POST /api/auth/forgot-password
// ─────────────────────────────────────────────

export const forgotPasswordSchema = z.object({
  email: emailField,
  turnstileToken: turnstileField,
});

// ─────────────────────────────────────────────
// POST /api/auth/reset-password
// ─────────────────────────────────────────────

export const resetPasswordSchema = z.object({
  token: resetTokenField,
  newPassword: passwordField,
});

// ─────────────────────────────────────────────
// POST /api/auth/google
// ─────────────────────────────────────────────

export const googleAuthSchema = z.object({
  idToken: googleIdTokenField,
});

// ─────────────────────────────────────────────
// PATCH /api/auth/me
//
// All fields optional. dob wire format: DD-MM-YYYY.
// ─────────────────────────────────────────────

export const updateProfileSchema = z.object({
  name: nameField.optional(),
  gender: genderField.optional(),
  dob: dobField.optional(),
  phone: phoneFieldOptional,
});

// ═══════════════════════════════════════════════════════════════
// Inferred types
// ═══════════════════════════════════════════════════════════════

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type GoogleAuthInput = z.infer<typeof googleAuthSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
