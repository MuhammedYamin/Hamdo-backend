import { ProviderRouter, classifyFailure } from './router.js';
import { EmailError } from './types.js';
import type { EmailProvider, SendEmailOptions } from './types.js';
import redisClient from '../../config/redis.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;

const fmt = (n: number): string => n.toString().padStart(2, '0');
const pass = (label: string): void => { passed++; console.log(`[${fmt(passed + failed)}] PASS  ${label}`); };
const fail = (label: string, detail: string): void => { failed++; console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`); };

const expectOk = async (label: string, fn: () => Promise<void>): Promise<void> => {
  try { await fn(); pass(label); }
  catch (err) { fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`); }
};

const expectErr = async (label: string, fn: () => Promise<void>): Promise<void> => {
  try { await fn(); fail(label, 'expected throw, got none'); }
  catch (err) {
    if (err instanceof EmailError) pass(label);
    else fail(label, `wrong error type: ${(err as Error).name}`);
  }
};

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${String(expected)}, got ${String(actual)}`);
};

// ═══════════════════════════════════════════════════════════════
// Fake provider
// ═══════════════════════════════════════════════════════════════

type FakeBehaviour =
  | { kind: 'OK' }
  | { kind: 'THROW'; error: Error }
  | { kind: 'THROW_AFTER_N'; error: Error; n: number };

class FakeProvider implements EmailProvider {
  public readonly name: string;
  public sendCount = 0;
  private behaviour: FakeBehaviour;

  constructor(name: string, behaviour: FakeBehaviour) {
    this.name = name;
    this.behaviour = behaviour;
  }

  setBehaviour(b: FakeBehaviour): void { this.behaviour = b; }

  async send(_options: SendEmailOptions): Promise<void> {
    this.sendCount++;
    if (this.behaviour.kind === 'OK') return;
    if (this.behaviour.kind === 'THROW') throw this.behaviour.error;
    if (this.behaviour.kind === 'THROW_AFTER_N' && this.sendCount > this.behaviour.n) {
      throw this.behaviour.error;
    }
  }

  async verify(): Promise<void> {
    if (this.behaviour.kind === 'THROW') throw this.behaviour.error;
  }
}

// Helper to build Nodemailer-like errors with responseCode.
const smtpErr = (code: number, message: string): Error => {
  const e = new Error(message) as Error & { responseCode: number };
  e.responseCode = code;
  return e;
};

const nodeErr = (code: string, message: string): Error => {
  const e = new Error(message) as Error & { code: string };
  e.code = code;
  return e;
};

const resetRedis = async (): Promise<void> => {
  try { await redisClient.del('email:cooldown:primary'); } catch {}
  try { await redisClient.del('email:cooldown:fallback'); } catch {}
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' email router adversarial suite — failover circuit breaker');
  console.log('══════════════════════════════════════════════════════════\n');

  const opts: SendEmailOptions = {
    to: 'test@example.com',
    subject: 'Test',
    html: '<p>t</p>',
    text: 't',
  };

  // ─────────────────────────────────────────────
  console.log('── 1. classifyFailure ──');

  expectEq('421 → RATE_LIMIT', classifyFailure(smtpErr(421, 'Too many connections')), 'RATE_LIMIT');
  expectEq('429 → RATE_LIMIT', classifyFailure(smtpErr(429, 'too many requests')), 'RATE_LIMIT');
  expectEq('554 + "quota" → QUOTA_EXCEEDED', classifyFailure(smtpErr(554, 'Daily quota exceeded')), 'QUOTA_EXCEEDED');
  expectEq('554 + "credit" → QUOTA_EXCEEDED', classifyFailure(smtpErr(554, 'Maximum credits exceeded')), 'QUOTA_EXCEEDED');
  expectEq('554 + "limit" → QUOTA_EXCEEDED', classifyFailure(smtpErr(554, 'Daily sending limit')), 'QUOTA_EXCEEDED');
  expectEq('554 bare → PERMANENT', classifyFailure(smtpErr(554, 'Bad transactional mail')), 'PERMANENT');
  expectEq('550 → PERMANENT', classifyFailure(smtpErr(550, 'Mailbox unavailable')), 'PERMANENT');
  expectEq('EAUTH → PERMANENT', classifyFailure(nodeErr('EAUTH', 'bad creds')), 'PERMANENT');
  expectEq('ECONNECTION → TRANSIENT', classifyFailure(nodeErr('ECONNECTION', 'net')), 'TRANSIENT');
  expectEq('ETIMEDOUT → TRANSIENT', classifyFailure(nodeErr('ETIMEDOUT', 'timeout')), 'TRANSIENT');
  expectEq('ESOCKET → TRANSIENT', classifyFailure(nodeErr('ESOCKET', 'sock')), 'TRANSIENT');
  expectEq('unknown → TRANSIENT (safe default)', classifyFailure(new Error('weird')), 'TRANSIENT');
  expectEq('message-only quota → QUOTA_EXCEEDED', classifyFailure(new Error('Daily quota exceeded')), 'QUOTA_EXCEEDED');
  expectEq('message-only rate limit → RATE_LIMIT', classifyFailure(new Error('Too many requests')), 'RATE_LIMIT');

  // ─────────────────────────────────────────────
  console.log('\n── 2. Happy path: primary serves ──');

  await resetRedis();
  {
    const primary = new FakeProvider('primary', { kind: 'OK' });
    const fallback = new FakeProvider('fallback', { kind: 'OK' });
    const router = new ProviderRouter([primary, fallback]);
    await expectOk('send succeeds', () => router.send(opts));
    expectEq('primary handled it', primary.sendCount, 1);
    expectEq('fallback untouched', fallback.sendCount, 0);
  }

  // ─────────────────────────────────────────────
  console.log('\n── 3. Primary quota → failover to fallback ──');

  await resetRedis();
  {
    const primary = new FakeProvider('primary', {
      kind: 'THROW',
      error: smtpErr(554, 'Maximum credits exceeded'),
    });
    const fallback = new FakeProvider('fallback', { kind: 'OK' });
    const router = new ProviderRouter([primary, fallback]);

    await expectOk('send succeeds via fallback', () => router.send(opts));
    expectEq('primary attempted once', primary.sendCount, 1);
    expectEq('fallback handled it', fallback.sendCount, 1);

    // Second send should skip cooling primary entirely
    await expectOk('second send succeeds', () => router.send(opts));
    expectEq('primary NOT retried during cooldown', primary.sendCount, 1);
    expectEq('fallback handled second too', fallback.sendCount, 2);
  }

  // ─────────────────────────────────────────────
  console.log('\n── 4. Primary rate limit → 1h cooldown, failover ──');

  await resetRedis();
  {
    const primary = new FakeProvider('primary', {
      kind: 'THROW',
      error: smtpErr(421, 'Too many connections'),
    });
    const fallback = new FakeProvider('fallback', { kind: 'OK' });
    const router = new ProviderRouter([primary, fallback]);
    await router.send(opts);
    expectEq('primary attempted', primary.sendCount, 1);
    expectEq('fallback handled', fallback.sendCount, 1);
  }

  // ─────────────────────────────────────────────
  console.log('\n── 5. Permanent error → no failover, throws ──');

  await resetRedis();
  {
    const primary = new FakeProvider('primary', {
      kind: 'THROW',
      error: smtpErr(550, 'Mailbox unavailable'),
    });
    const fallback = new FakeProvider('fallback', { kind: 'OK' });
    const router = new ProviderRouter([primary, fallback]);
    await expectErr('permanent error throws', () => router.send(opts));
    expectEq('fallback NOT tried (would fail too)', fallback.sendCount, 0);
  }

  // ─────────────────────────────────────────────
  console.log('\n── 6. Transient error → failover, short cooldown ──');

  await resetRedis();
  {
    const primary = new FakeProvider('primary', {
      kind: 'THROW',
      error: nodeErr('ECONNECTION', 'connection refused'),
    });
    const fallback = new FakeProvider('fallback', { kind: 'OK' });
    const router = new ProviderRouter([primary, fallback]);
    await expectOk('transient → failover succeeds', () => router.send(opts));
    expectEq('fallback handled', fallback.sendCount, 1);
  }

  // ─────────────────────────────────────────────
  console.log('\n── 7. Both providers fail → throws ──');

  await resetRedis();
  {
    const primary = new FakeProvider('primary', {
      kind: 'THROW',
      error: smtpErr(421, 'rate limit'),
    });
    const fallback = new FakeProvider('fallback', {
      kind: 'THROW',
      error: nodeErr('ECONNECTION', 'down'),
    });
    const router = new ProviderRouter([primary, fallback]);
    await expectErr('both down → EmailError', () => router.send(opts));
    expectEq('primary attempted', primary.sendCount, 1);
    expectEq('fallback attempted', fallback.sendCount, 1);
  }

  // ─────────────────────────────────────────────
  console.log('\n── 8. All cooling → last-resort attempt ──');

  await resetRedis();
  {
    const primary = new FakeProvider('primary', {
      kind: 'THROW',
      error: smtpErr(421, 'rate limit'),
    });
    const fallback = new FakeProvider('fallback', {
      kind: 'THROW',
      error: smtpErr(421, 'rate limit'),
    });
    const router = new ProviderRouter([primary, fallback]);

    // First send: both go into cooldown
    await expectErr('first send fails', () => router.send(opts));
    const primaryAfter1 = primary.sendCount;

    // Second send: both are cooling, router should still attempt the
    // soonest-expiring one as last resort.
    await expectErr('second send also fails', () => router.send(opts));
    expectEq('primary re-attempted as last resort', primary.sendCount > primaryAfter1, true);
  }

  // ─────────────────────────────────────────────
  console.log('\n── 9. Recovery: primary comes back after cooldown ──');

  await resetRedis();
  {
    const primary = new FakeProvider('primary', {
      kind: 'THROW',
      error: smtpErr(421, 'rate limit'),
    });
    const fallback = new FakeProvider('fallback', { kind: 'OK' });
    const router = new ProviderRouter([primary, fallback]);

    await router.send(opts);
    expectEq('fallback used', fallback.sendCount, 1);

    // Simulate cooldown expiry by deleting the Redis key directly.
    // (In production, Redis TTL handles this automatically.)
    await redisClient.del('email:cooldown:primary');

    // Heal the primary and send again — should come back to primary.
    primary.setBehaviour({ kind: 'OK' });
    await router.send(opts);
    expectEq('primary attempted after cooldown', primary.sendCount, 2);
    expectEq('fallback NOT hit', fallback.sendCount, 1);
  }

  // ─────────────────────────────────────────────
  console.log('\n── 10. Constructor refuses empty list ──');

  await expectErr('empty providers → EmailError', async () => {
    new ProviderRouter([]);
  });

  // ─────────────────────────────────────────────
  console.log('\n── 11. verifyAll does not throw when provider down ──');

  {
    const primary = new FakeProvider('primary', {
      kind: 'THROW',
      error: nodeErr('ECONNECTION', 'down'),
    });
    const fallback = new FakeProvider('fallback', { kind: 'OK' });
    const router = new ProviderRouter([primary, fallback]);
    await expectOk('verifyAll returns results, no throw', async () => {
      const results = await router.verifyAll();
      if (results.length !== 2) throw new Error(`expected 2 results, got ${results.length}`);
    });
  }

  // ─────────────────────────────────────────────
  console.log('\n── 12. Order is respected (fallback first if configured) ──');

  await resetRedis();
  {
    const first = new FakeProvider('primary', { kind: 'OK' });
    const second = new FakeProvider('fallback', { kind: 'OK' });
    const router = new ProviderRouter([first, second]);
    await router.send(opts);
    expectEq('first in list handles', first.sendCount, 1);
    expectEq('second untouched', second.sendCount, 0);
  }

  // ─────────────────────────────────────────────
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
  console.log('══════════════════════════════════════════════════════════\n');

  // Clean up test keys before exit
  await resetRedis();
  process.exit(failed > 0 ? 1 : 0);
};

main().catch((err) => {
  console.error('Suite crashed:', err);
  process.exit(1);
});
