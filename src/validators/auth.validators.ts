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
// Wire accepts spaces, hyphens, parens, dots for readability.
// Stored form is digits-only with optional leading '+'. Never guesses
// the country code. 8-15 digits after the optional '+'.
//
// Three-way semantics for PATCH /me:
//   undefined = no change, null = clear, '' = clear, string = update.
// ─────────────────────────────────────────────

const PHONE_MAX_INPUT_LEN = 25;
const PHONE_FORMATTING_CHARS = /[\s\-().]/g;
const PHONE_NORMALIZED_PATTERN = /^\+?\d{8,15}$/;

const normalizePhone = (raw: string): string | null => {
  if (raw.length > PHONE_MAX_INPUT_LEN) return null;
  const stripped = raw.replace(PHONE_FORMATTING_CHARS, '');
  if (!PHONE_NORMALIZED_PATTERN.test(stripped)) return null;
  return stripped;
};

const PHONE_FORMAT_HELP =
  'Phone must be a valid international number (8-15 digits, optional leading +)';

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
    if (v === undefined) return undefined;
    if (v === null) return null;
    const t = v.trim();
    if (t === '') return null;
    const normalized = normalizePhone(t);
    if (normalized === null) {
      ctx.addIssue({ code: 'custom', message: PHONE_FORMAT_HELP });
      return z.NEVER;
    }
    return normalized;
  });

// ─────────────────────────────────────────────
// Bio — plain text, 200 char cap
//
// Same three-way semantics as phone. Rejects angle brackets so bio can
// never smuggle HTML into a future template. Control chars (except tab
// and newline) also rejected.
// ─────────────────────────────────────────────

const BIO_MAX_LEN = 200;

const bioFieldOptional = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v) => {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const t = v.trim();
    return t === '' ? null : t;
  })
  .refine(
    (v) => v === undefined || v === null || v.length <= BIO_MAX_LEN,
    `Bio must be ${BIO_MAX_LEN} characters or fewer`
  )
  .refine(
    (v) => v === undefined || v === null || !/[<>]/.test(v),
    'Bio cannot contain HTML characters'
  )
  .refine(
    (v) =>
      v === undefined ||
      v === null ||
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v),
    'Bio contains invalid control characters'
  );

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

// ─────────────────────────────────────────────
// POST /api/auth/google
//
// ─────────────────────────────────────────────

export const googleAuthSchema = z.object({
  idToken: googleIdTokenField,
});

// ─────────────────────────────────────────────
// POST /api/auth/apple
//
// ─────────────────────────────────────────────

const appleFullNameField = z
  .object({
    givenName: z.string().max(100).nullable().optional(),
    familyName: z.string().max(100).nullable().optional(),
  })
  .nullable()
  .optional();

export const appleAuthSchema = z.object({
  identityToken: z
    .string('Apple identity token must be a string')
    .min(1, 'Apple identity token is required')
    .max(8192, 'Apple identity token is too long'),
  fullName: appleFullNameField,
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
  bio: bioFieldOptional,
});

// ─────────────────────────────────────────────
// POST /api/auth/refresh
// POST /api/auth/logout
// Both take the raw refresh token in the body (mobile storage).
// ─────────────────────────────────────────────

const refreshTokenField = z
  .string('Refresh token must be a string')
  .min(1, 'Refresh token is required')
  .max(4096, 'Refresh token is too long');

export const refreshSchema = z.object({
  refreshToken: refreshTokenField,
});

export const logoutSchema = z.object({
  refreshToken: refreshTokenField,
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
export type AppleAuthInput = z.infer<typeof appleAuthSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;
export type LogoutInput = z.infer<typeof logoutSchema>;
