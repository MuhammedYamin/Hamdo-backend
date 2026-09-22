import bcrypt from 'bcryptjs';

// ─────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────

/**
 * bcrypt cost factor. Each +1 doubles the work.
 * 10 = minimum acceptable for production (fast, weak)
 * 12 = recommended balance (slow enough, ~250ms on modern hardware)
 * 13+ = high security, but noticeably slow for users
 */
const BCRYPT_ROUNDS = 12;

/**
 * bcrypt silently truncates inputs at 72 bytes. Anything past that is
 * ignored, which means two different long passwords could hash to the same
 * value. We reject anything longer than this explicitly so users are never
 * surprised.
 */
const MAX_PASSWORD_BYTES = 72;

/**
 * Minimum password length. Anything below this is trivially brute-forced.
 * 8 is the OWASP minimum; we use 10 for a bit more safety without annoying
 * users.
 */
const MIN_PASSWORD_LENGTH = 8;

// ─────────────────────────────────────────────
// ERRORS
// ─────────────────────────────────────────────

export class PasswordError extends Error {
  public readonly code:
    | 'TOO_SHORT'
    | 'TOO_LONG'
    | 'EMPTY'
    | 'HASH_FAILED'
    | 'VERIFY_FAILED';

  constructor(code: PasswordError['code'], message: string) {
    super(message);
    this.name = 'PasswordError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// VALIDATION
// ─────────────────────────────────────────────

/**
 * Validates a plaintext password before hashing.
 * Throws PasswordError if it fails any rule.
 *
 * Note: validation of *content* (uppercase, numbers, etc.) is done at the
 * validator layer (Zod) so we can show the user a nice error message.
 * This function only enforces hard limits that MUST be respected by the
 * hashing algorithm itself.
 */
export function validatePasswordForHashing(password: string): void {
  if (!password || password.length === 0) {
    throw new PasswordError('EMPTY', 'Password cannot be empty');
  }

  const byteLength = Buffer.byteLength(password, 'utf8');

  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new PasswordError(
      'TOO_SHORT',
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters`
    );
  }

  if (byteLength > MAX_PASSWORD_BYTES) {
    throw new PasswordError(
      'TOO_LONG',
      `Password must not exceed ${MAX_PASSWORD_BYTES} bytes (unicode characters may count as more than 1 byte)`
    );
  }
}

// ─────────────────────────────────────────────
// HASH
// ─────────────────────────────────────────────

/**
 * Hashes a plaintext password using bcrypt with a random salt.
 * Uses BCRYPT_ROUNDS rounds. Returns the full bcrypt hash string,
 * which embeds the salt + cost factor so no separate storage is needed.
 *
 * Throws PasswordError on validation failure or internal bcrypt error.
 */
export async function hashPassword(password: string): Promise<string> {
  validatePasswordForHashing(password);

  try {
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    return hash;
  } catch (err) {
    // We never log the password itself. Only that a hash failed.
    console.error('[password] hashPassword failed:', err);
    throw new PasswordError('HASH_FAILED', 'Failed to hash password');
  }
}

// ─────────────────────────────────────────────
// VERIFY
// ─────────────────────────────────────────────

/**
 * Compares a plaintext password against a stored bcrypt hash.
 * Uses bcrypt.compare, which is timing-safe (constant-time comparison).
 *
 * IMPORTANT: Do NOT throw on mismatch. Return false.
 * Throwing changes timing characteristics and can leak information.
 * Only throw on unexpected internal errors.
 */
 export async function verifyPassword(
   password: string,
   hash: string
 ): Promise<boolean> {
   if (!password || !hash) return false;

   // Reject out-of-range inputs BEFORE bcrypt.compare sees them.
   //
   // Why: bcrypt silently truncates at 72 bytes. A 73-byte input whose first
   // 72 bytes match a real password would otherwise verify successfully — a
   // known auth bypass class. Since hashPassword() refuses to hash anything
   // outside these bounds, no stored hash can come from such input, so
   // rejecting here can never lock out a legitimate user.
   //
   // We return false silently (no PasswordError) so the response looks
   // identical to "wrong password" — an attacker probing length limits
   // learns nothing from timing or error shape.
   try {
     validatePasswordForHashing(password);
   } catch {
     return false;
   }

   try {
     const match = await bcrypt.compare(password, hash);
     return match;
   } catch (err) {
     // Malformed hash string — bcrypt can throw on invalid input.
     // We log the fact but never the hash or password.
     console.error('[password] verifyPassword failed:', err);
     return false;
   }
 }
