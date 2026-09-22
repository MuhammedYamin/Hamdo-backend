import crypto from 'node:crypto';

// ─────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────

/**
 * 32 bytes = 256 bits of entropy. Birthday collisions are negligible
 * (2^128 attempts for 50% probability). Hex-encoded this is 64 chars —
 * safe to embed in URLs and DB columns without escaping.
 */
const RANDOM_TOKEN_BYTES = 32;

/**
 * 6-digit OTP. Chosen because the mobile OtpScreen already renders 6 boxes
 * and 10^6 space × rate-limiting × short expiry is the accepted industry
 * norm (Google, GitHub, AWS all use 6 digits).
 */
export const OTP_LENGTH = 6;
const OTP_MAX_EXCLUSIVE = 10 ** OTP_LENGTH; // 1,000,000

// ─────────────────────────────────────────────
// ERRORS
// ─────────────────────────────────────────────

export class TokenError extends Error {
  public readonly code: 'RANDOM_FAILED' | 'INVALID_INPUT';

  constructor(code: TokenError['code'], message: string) {
    super(message);
    this.name = 'TokenError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// TOKEN
// ─────────────────────────────────────────────

/**
 * Returns a 64-char hex string (32 random bytes).
 *
 * Use for: password reset tokens, email verification tokens — anything
 * stored in the DB and handed back via a URL or email link. The only way
 * to forge one is to guess 256 bits of CSPRNG output.
 *
 * Why crypto.randomBytes and not Math.random:
 *   Math.random is seeded from a small internal state and is predictable
 *   from a handful of outputs. If an attacker can observe a few OTPs /
 *   tokens issued by the same process (they can — they receive their
 *   own), Math.random becomes a solvable PRNG state. randomBytes reads
 *   from the OS entropy pool (getrandom(2) / /dev/urandom) and cannot
 *   be predicted from prior output.
 */
export const generateRandomToken = (): string => {
  try {
    return crypto.randomBytes(RANDOM_TOKEN_BYTES).toString('hex');
  } catch (err) {
    // We never log the generated value. Only that generation failed.
    console.error('[tokens] generateRandomToken failed:', err);
    throw new TokenError('RANDOM_FAILED', 'Failed to generate random token');
  }
};

// ─────────────────────────────────────────────
// OTP
// ─────────────────────────────────────────────

/**
 * Returns a 6-digit numeric OTP as a zero-padded string, e.g. "042917".
 *
 * Why padStart:
 *   crypto.randomInt(0, 1_000_000) can return 42. Without padding, the OTP
 *   would be the string "42" — not a 6-digit code. The mobile UI expects
 *   exactly 6 characters. Padding preserves the uniform 10^6 distribution
 *   across all codes.
 *
 * Why randomInt and not randomBytes(...) % 1_000_000:
 *   Let R = 2^32 = 4,294,967,296. 4,294,967,296 % 1,000,000 = 967,296.
 *   That means values in [0, 967,296) get one extra slot in the mapping —
 *   they're slightly more likely. randomInt() uses rejection sampling to
 *   produce a perfectly uniform result, closing this bias.
 */
export const generateOTP = (): string => {
  try {
    const n = crypto.randomInt(0, OTP_MAX_EXCLUSIVE);
    return n.toString().padStart(OTP_LENGTH, '0');
  } catch (err) {
    console.error('[tokens] generateOTP failed:', err);
    throw new TokenError('RANDOM_FAILED', 'Failed to generate OTP');
  }
};

// ─────────────────────────────────────────────
// TIMING-SAFE COMPARISON
// ─────────────────────────────────────────────

/**
 * Constant-time string comparison.
 *
 * Use for: comparing a user-submitted OTP against the OTP stored on the
 * user row; comparing a password-reset token from an email link against
 * the DB value.
 *
 * Do NOT use for: comparing passwords. Bcrypt's compare is already
 * constant-time against the hash and accounts for hashing cost. Feeding
 * passwords here would bypass bcrypt entirely.
 *
 * Why hash both sides first:
 *   Node's crypto.timingSafeEqual throws when the two buffers have
 *   different lengths. If we passed strings of different lengths directly,
 *   the throw itself would leak length information (a 1-char OTP fails
 *   instantly; a 6-char OTP takes microseconds longer). SHA-256 produces
 *   a fixed 32-byte digest regardless of input size, so the timing is
 *   identical for "wrong length" and "wrong value".
 *
 * Returns false (not throws) on non-string input so callers don't need
 * to pre-validate.
 */
export const timingSafeEqual = (a: string, b: string): boolean => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;

  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
};
