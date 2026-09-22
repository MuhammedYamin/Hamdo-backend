// ─────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────

/**
 * Cap input length BEFORE regex work. A 10 MB title passed through a chain
 * of Unicode regex replacements is a cheap CPU-burn DoS. 200 chars is
 * generous for any real title in any script.
 */
const MAX_INPUT_LENGTH = 200;

/**
 * Cap output length. URL renderers, email clients, and mobile deep links
 * all degrade past ~100 chars. 80 is the same cap used by WordPress and
 * Ghost. Note: this is a code-point count, not a byte count — an
 * 80-character Arabic slug is ~160 UTF-8 bytes, still well under the
 * MariaDB VARCHAR(191) utf8mb4 index limit Prisma emits for @unique.
 */
const MAX_SLUG_LENGTH = 80;

/**
 * Only reached when the input has zero letters, numbers, or marks —
 * i.e. emoji-only or punctuation-only titles. Real titles in any human
 * script will never hit this path.
 */
const FALLBACK_SLUG = 'article';

// ─────────────────────────────────────────────
// SLUG
// ─────────────────────────────────────────────

/**
 * Produce a URL-safe slug that PRESERVES the original script.
 *
 * Hamdoo publishes content in Arabic, Urdu, Hindi, Kannada, Malayalam,
 * Tamil, Bengali, English, and more. ASCII transliteration is not an
 * option — there is no unambiguous Roman mapping for Kannada, and even
 * Arabic transliteration ("Fiqh" vs "Fiq'h" vs "Fik'h") is a losing
 * battle. Preserving Unicode is what Wikipedia, Al-Jazeera, and every
 * other multilingual publisher does.
 *
 * Pipeline:
 *   1. Type guard + length cap (DoS protection)
 *   2. NFC normalize — canonical composition. Do NOT use NFKD: it
 *      decomposes Indic combining marks and breaks the script.
 *   3. Lowercase — no-op for caseless scripts (Arabic, Indic); correct
 *      for Latin/Greek/Cyrillic.
 *   4. Strip anything that is not a Unicode letter, number, mark,
 *      whitespace, or hyphen. This removes URL-dangerous characters
 *      (/ ? # & = % + ; : @ , . quotes, control chars) while preserving
 *      every human script.
 *   5. Whitespace → single hyphen.
 *   6. Collapse multiple hyphens.
 *   7. Trim leading/trailing hyphens.
 *   8. Cap length code-point-safely (not UTF-16-safe slicing, which can
 *      split a surrogate pair).
 *   9. Trim a trailing hyphen that the cap may have exposed.
 *  10. Fall back only if the result is empty.
 *
 * Slug uniqueness is NOT this function's job. The service layer checks
 * the DB and appends -1, -2, etc. on collision, with the @unique DB
 * constraint as the final arbiter against races.
 */
export const generateSlug = (title: string): string => {
  if (typeof title !== 'string' || title.length === 0) return FALLBACK_SLUG;

  const capped = title.slice(0, MAX_INPUT_LENGTH);

  const transformed = capped
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  // Code-point-safe slice: Array.from iterates by code point, so we never
  // split a surrogate pair (which would produce an invalid lone surrogate
  // and break the URL).
  const cappedSlug = Array.from(transformed)
    .slice(0, MAX_SLUG_LENGTH)
    .join('')
    .replace(/-+$/g, '');

  return cappedSlug.length > 0 ? cappedSlug : FALLBACK_SLUG;
};
