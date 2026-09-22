import type { EmailProvider, SendEmailOptions } from './types.js';
import { EmailError } from './types.js';
import redisClient from '../../config/redis.js';

// ─────────────────────────────────────────────
// Error classification
// ─────────────────────────────────────────────

export type FailureKind =
  | 'RATE_LIMIT'        // 421 — hourly cap
  | 'QUOTA_EXCEEDED'    // 554 / 401 — daily or monthly cap
  | 'TRANSIENT'         // network, DNS, connection reset
  | 'PERMANENT';        // bad address, unverified domain, auth failure

/**
 * Inspect an unknown error thrown by a provider and classify it.
 *
 * The mapping comes from Brevo's documented behaviour:
 *   - SMTP 421 → hourly rate limit (temporary, ~1h)
 *   - SMTP 554 with "quota"/"credits" → daily/monthly cap
 *   - SMTP 550 → bad recipient (permanent; failover won't help)
 *   - ECONNECTION / ETIMEDOUT / ESOCKET → network (transient)
 *   - EAUTH → bad SMTP credentials (permanent; config problem)
 *
 * Nodemailer surfaces SMTP reply codes on `err.responseCode` (number).
 * We also string-check the message because Brevo does not always populate
 * the numeric code consistently across SMTP and API paths.
 */
export const classifyFailure = (err: unknown): FailureKind => {
  const anyErr = err as { responseCode?: number; code?: string; message?: string };
  const code = anyErr.responseCode;
  const msg = (anyErr.message ?? '').toLowerCase();
  const nodeCode = anyErr.code ?? '';

  // Permanent — do not fail over, the other provider will fail too
  if (code === 550 || code === 551 || code === 553) return 'PERMANENT';
  if (nodeCode === 'EAUTH' || nodeCode === 'EENVELOPE') return 'PERMANENT';

  // Quota — Brevo returns 554 with this text when the daily/monthly cap is hit
  if (code === 554) {
    if (msg.includes('quota') || msg.includes('credit') || msg.includes('limit')) {
      return 'QUOTA_EXCEEDED';
    }
    return 'PERMANENT';
  }

  // Rate limit — 421 is RFC-5321 "service not available"
  if (code === 421 || code === 429) return 'RATE_LIMIT';
  if (msg.includes('too many') || msg.includes('rate limit')) return 'RATE_LIMIT';

  // Quota detected via message only (some Brevo paths omit responseCode)
  if (msg.includes('quota') || msg.includes('credits exceeded')) {
    return 'QUOTA_EXCEEDED';
  }

  // Network / transient
  if (
    nodeCode === 'ECONNECTION' ||
    nodeCode === 'ETIMEDOUT' ||
    nodeCode === 'ESOCKET' ||
    nodeCode === 'ECONNRESET' ||
    nodeCode === 'EDNS'
  ) {
    return 'TRANSIENT';
  }

  // Default: treat as transient (retry with fallback) rather than permanent.
  // Safer for uptime; worst case we fail over and both fail.
  return 'TRANSIENT';
};

// ─────────────────────────────────────────────
// Cooldown durations (milliseconds)
// ─────────────────────────────────────────────

const COOLDOWN_MS: Record<FailureKind, number> = {
  RATE_LIMIT: 60 * 60 * 1000,               // 1 hour
  QUOTA_EXCEEDED: 24 * 60 * 60 * 1000,      // 24 hours
  TRANSIENT: 5 * 60 * 1000,                 // 5 minutes
  PERMANENT: 0,                              // never set a cooldown
};

// ─────────────────────────────────────────────
// Router
// ─────────────────────────────────────────────

interface ProviderEntry {
  provider: EmailProvider;
  /** Redis key for this provider's cooldown expiry (epoch ms as string). */
  cooldownKey: string;
}

/**
 * ProviderRouter owns an ordered list of providers and implements the
 * circuit-breaker failover. It is the only thing the rest of the app
 * talks to — the auth service calls `router.send()` and has no idea
 * whether Brevo or SES handled it.
 *
 * State is stored in Redis (not in-memory) so a process restart does not
 * forget that Brevo is cooling down. Without persistence, every deploy
 * during an incident would immediately re-hammer the primary.
 */
export class ProviderRouter {
  private readonly entries: ProviderEntry[];

  constructor(providers: EmailProvider[]) {
    if (providers.length === 0) {
      throw new EmailError('CONFIG', 'ProviderRouter requires at least one provider');
    }
    this.entries = providers.map((p) => ({
      provider: p,
      cooldownKey: `email:cooldown:${p.name}`,
    }));
  }

  /** Read the cooldown expiry for a provider (epoch ms), or 0 if not cooling. */
  private async getCooldownUntil(entry: ProviderEntry): Promise<number> {
    try {
      const raw = await redisClient.get(entry.cooldownKey);
      if (!raw) return 0;
      const n = Number(raw);
      return Number.isFinite(n) ? n : 0;
    } catch {
      // Redis is a cache, not the source of truth. If it's down, assume
      // the provider is healthy and let the send attempt discover otherwise.
      return 0;
    }
  }

  /** Set a cooldown for a provider. TTL is auto-expired by Redis. */
  private async setCooldown(entry: ProviderEntry, ms: number): Promise<void> {
    if (ms <= 0) return;
    const until = Date.now() + ms;
    const ttlSeconds = Math.ceil(ms / 1000);
    try {
      await redisClient.set(entry.cooldownKey, String(until), { EX: ttlSeconds });
    } catch {
      // Best-effort. A failed write means we might retry the provider
      // sooner than intended; not a security or data-loss issue.
    }
  }

  /** Clear a provider's cooldown (used when a HALF_OPEN probe succeeds). */
  private async clearCooldown(entry: ProviderEntry): Promise<void> {
    try {
      await redisClient.del(entry.cooldownKey);
    } catch {
      // Best-effort.
    }
  }

  /**
   * Send an email, trying providers in order, skipping any that are in
   * cooldown. Returns silently on first success. Throws EmailError if
   * every provider fails.
   *
   * On the last resort (all cooling), we attempt the one with the
   * soonest expiry anyway — a verification email that arrives late is
   * always better than one that never arrives.
   */
  async send(options: SendEmailOptions): Promise<void> {
    const now = Date.now();

    const ready: ProviderEntry[] = [];
    const cooling: Array<{ entry: ProviderEntry; until: number }> = [];

    for (const entry of this.entries) {
      const until = await this.getCooldownUntil(entry);
      if (until <= now) ready.push(entry);
      else cooling.push({ entry, until });
    }

    // Last resort: sort cooling by soonest expiry and append.
    cooling.sort((a, b) => a.until - b.until);
    const ordered: Array<ProviderEntry & { wasCooling: boolean }> = [
      ...ready.map((e) => ({ ...e, wasCooling: false })),
      ...cooling.map(({ entry }) => ({ ...entry, wasCooling: true })),
    ];

    let lastError: unknown = null;
    const attempts: string[] = [];

    for (const { provider, cooldownKey, wasCooling } of ordered) {
      const entry: ProviderEntry = { provider, cooldownKey };
      try {
        await provider.send(options);

        // Success. If this provider was cooling, clear the cooldown —
        // it has recovered.
        if (wasCooling) await this.clearCooldown(entry);
        return;
      } catch (err) {
        lastError = err;
        attempts.push(`${provider.name}:${(err as Error).message}`);

        const kind = classifyFailure(err);

        if (kind === 'PERMANENT') {
          // Failover cannot fix a bad recipient or bad From domain.
          throw new EmailError(
            'SEND_FAILED',
            `Permanent failure on ${provider.name}: ${(err as Error).message}`
          );
        }

        // Mark this provider as cooling and continue to the next.
        await this.setCooldown(entry, COOLDOWN_MS[kind]);
      }
    }

    throw new EmailError(
      'SEND_FAILED',
      `All email providers failed: ${attempts.join(' | ')}`
    );
  }

  /**
   * Startup health check. Runs `verify()` on each provider concurrently,
   * but never throws. A down relay must not prevent the API from booting
   * — the router will discover health on the first real send anyway.
   */
  async verifyAll(): Promise<{ name: string; ok: boolean; error?: string }[]> {
    const results = await Promise.all(
      this.entries.map(async ({ provider }) => {
        try {
          await provider.verify();
          return { name: provider.name, ok: true };
        } catch (err) {
          return {
            name: provider.name,
            ok: false,
            error: (err as Error).message,
          };
        }
      })
    );
    return results;
  }
}
