// ─────────────────────────────────────────────
// Send options — the shape every provider receives
// ─────────────────────────────────────────────

export interface SendEmailOptions {
  /** Single recipient. We do not support cc/bcc — every email we send
   *  is transactional, one-to-one. Prevents accidental mailing-list use. */
  to: string;
  subject: string;
  /** Full HTML body, already rendered from a template. */
  html: string;
  /** Plaintext fallback. Every email MUST have one — some clients block
   *  HTML, and spam filters penalize HTML-only mail. */
  text: string;
}

// ─────────────────────────────────────────────
// Provider contract
// ─────────────────────────────────────────────

/**
 * Every email backend (Brevo now, AWS SES later, maybe a null-provider
 * for tests) implements this exact interface. Swapping providers is a
 * one-env-var change (EMAIL_PROVIDER) because the auth service only ever
 * touches this interface, never a concrete provider.
 */
export interface EmailProvider {
  /** Human-readable name, used in logs. Never used in security decisions. */
  readonly name: string;

  /**
   * Send one email. Throws EmailError on any failure — success means the
   * SMTP server accepted the message. Delivery (inbox vs spam) is out of
   * scope; SMTP gives us no such guarantee anyway.
   */
  send(options: SendEmailOptions): Promise<void>;

  /**
   * Optional startup health check. Callers (server.ts) SHOULD call this
   * once at boot inside a try/catch and log-only on failure — a
   * temporarily-down SMTP relay must never prevent the API from starting.
   */
  verify(): Promise<void>;
}

// ─────────────────────────────────────────────
// Rendered template output — what a template function returns
// ─────────────────────────────────────────────

/**
 * Templates return this shape; the caller passes it into
 * EmailProvider.send() after adding the `to` field. Keeps templates
 * recipient-agnostic so they are pure functions, easy to test, and
 * reusable across flows (e.g. a future re-verification email).
 */
export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

// ─────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────

/**
 * Typed email error. Route handlers translate CONFIG and PROVIDER_UNKNOWN
 * to 500 (server misconfiguration) and INVALID_INPUT to 400 (programmer
 * error — a template rendered malformed data). SEND_FAILED and
 * VERIFY_FAILED are operationally interesting but should not surface to
 * the end user: registration must succeed even if Brevo is unreachable.
 */
export class EmailError extends Error {
  public readonly code:
    | 'CONFIG'
    | 'INVALID_INPUT'
    | 'SEND_FAILED'
    | 'VERIFY_FAILED'
    | 'PROVIDER_UNKNOWN';

  constructor(code: EmailError['code'], message: string) {
    super(message);
    this.name = 'EmailError';
    this.code = code;
  }
}
