// ─────────────────────────────────────────────
// Turnstile verification
// Server-side check of a Cloudflare Turnstile token via Siteverify.
// Tokens are single-use, valid 5 minutes, max 2048 chars.
// ─────────────────────────────────────────────

const SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

// Siteverify is usually <200ms. 10s is generous; a hung Cloudflare
// must not hang our request. Fail closed on timeout.
const VERIFY_TIMEOUT_MS = 10_000;

// ─────────────────────────────────────────────
// Error
// ─────────────────────────────────────────────

export class TurnstileError extends Error {
  public readonly code:
    | 'CONFIG'
    | 'NETWORK'
    | 'TIMEOUT'
    | 'REJECTED'
    | 'INVALID_RESPONSE';

  constructor(code: TurnstileError['code'], message: string) {
    super(message);
    this.name = 'TurnstileError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// Response shape from Siteverify
// ─────────────────────────────────────────────

interface SiteverifyResponse {
  success: boolean;
  'error-codes'?: string[];
  challenge_ts?: string;
  hostname?: string;
  action?: string;
  cdata?: string;
}

// ─────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────

const getSecret = (): string => {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret || secret.length < 10) {
    throw new TurnstileError(
      'CONFIG',
      'TURNSTILE_SECRET_KEY is missing or invalid'
    );
  }
  return secret;
};

// ─────────────────────────────────────────────
// Verify
// ─────────────────────────────────────────────

/**
 * Verifies a Turnstile token.
 *
 * Success → resolves void.
 * Failure → throws TurnstileError. Caller maps REJECTED / TIMEOUT /
 * NETWORK to a client-facing error (all 400-ish). CONFIG and
 * INVALID_RESPONSE are 500s (our problem, not the user's).
 *
 * `remoteIp` is optional. When provided, Cloudflare cross-checks it
 * against the IP that solved the challenge. Pass `req.ip` — but only
 * after `app.set('trust proxy', ...)` is configured, otherwise req.ip
 * is the reverse-proxy's IP and the check will misfire.
 */
export const verifyTurnstileToken = async (
  token: string,
  remoteIp?: string
): Promise<void> => {
  // Fail fast on obviously bad input before spending a network round-trip.
  if (typeof token !== 'string' || token.length === 0) {
    throw new TurnstileError('REJECTED', 'Turnstile token is empty');
  }
  // Cloudflare caps tokens at 2048 chars. Anything longer is a fake.
  if (token.length > 2048) {
    throw new TurnstileError('REJECTED', 'Turnstile token too long');
  }

  const secret = getSecret();

  const body: Record<string, string> = { secret, response: token };
  if (remoteIp && typeof remoteIp === 'string' && remoteIp.length > 0) {
    body.remoteip = remoteIp;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    // AbortError → timeout. Everything else → network failure.
    if (err instanceof Error && err.name === 'AbortError') {
      throw new TurnstileError('TIMEOUT', 'Turnstile verification timed out');
    }
    throw new TurnstileError(
      'NETWORK',
      `Turnstile network error: ${(err as Error).message}`
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new TurnstileError(
      'NETWORK',
      `Turnstile HTTP ${res.status}`
    );
  }

  let data: SiteverifyResponse;
  try {
    data = (await res.json()) as SiteverifyResponse;
  } catch {
    throw new TurnstileError(
      'INVALID_RESPONSE',
      'Turnstile returned non-JSON response'
    );
  }

  if (typeof data.success !== 'boolean') {
    throw new TurnstileError(
      'INVALID_RESPONSE',
      'Turnstile response missing "success" field'
    );
  }

  if (data.success) return;

  // Failure. Distinguish config errors (our fault) from user errors.
  const errorCodes = data['error-codes'] ?? [];

  // `invalid-input-secret` or `missing-input-secret` means our secret
  // is wrong — that is a CONFIG problem, not a bad token. Never surface
  // this to the client as "wrong token".
  if (
    errorCodes.includes('missing-input-secret') ||
    errorCodes.includes('invalid-input-secret')
  ) {
    throw new TurnstileError(
      'CONFIG',
      `Turnstile secret rejected by Cloudflare: ${errorCodes.join(',')}`
    );
  }

  // All other failures are the user's token being bad, expired, or reused.
  // We deliberately do NOT echo `error-codes` back to the client — that
  // leaks Cloudflare's internal taxonomy. The generic message is enough.
  throw new TurnstileError('REJECTED', 'Turnstile verification failed');
};
