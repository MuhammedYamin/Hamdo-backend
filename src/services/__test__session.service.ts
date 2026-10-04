import 'dotenv/config';
import { prisma } from '../lib/prisma.js';
import {
  createSession,
  rotateSession,
  findActiveByRawToken,
  revokeSession,
  revokeByRawToken,
  revokeAllForUser,
  cleanupExpiredSessions,
  hashRefreshToken,
  SessionError,
} from './session.service.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;

const fmt = (n: number): string => n.toString().padStart(2, '0');
const pass = (label: string): void => { passed++; console.log(`[${fmt(passed + failed)}] PASS  ${label}`); };
const fail = (label: string, detail: string): void => { failed++; console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`); };

const expectOk = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
  try { await fn(); pass(label); }
  catch (err) { fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`); }
};

const expectErr = async (
  label: string,
  fn: () => Promise<unknown>,
  code?: SessionError['code']
): Promise<void> => {
  try {
    await fn();
    fail(label, 'expected throw, got none');
  } catch (err) {
    if (!(err instanceof SessionError)) {
      fail(label, `wrong error class: ${(err as Error).name}`);
      return;
    }
    if (code && err.code !== code) {
      fail(label, `expected code ${code}, got ${err.code}`);
      return;
    }
    pass(label);
  }
};

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const expectTruthy = (label: string, value: unknown): void => {
  if (value) pass(label);
  else fail(label, `expected truthy, got ${JSON.stringify(value)}`);
};

const fakeJwt = (seed: string): string =>
  `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(seed).toString('base64url')}.sig_${seed}`;

const futureDate = (ms = 30 * 24 * 60 * 60 * 1000): Date => new Date(Date.now() + ms);
const pastDate = (ms = 60 * 1000): Date => new Date(Date.now() - ms);

// ═══════════════════════════════════════════════════════════════
// Test user setup / teardown
// ═══════════════════════════════════════════════════════════════

const TEST_EMAIL_PREFIX = '__test_session_';

interface TestUser { id: string; }

const createTestUser = async (label: string): Promise<TestUser> => {
  const email = `${TEST_EMAIL_PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const user = await prisma.user.create({
    data: { email, provider: 'email', emailVerified: true },
    select: { id: true },
  });
  return user;
};

const cleanupTestUsers = async (): Promise<void> => {
  await prisma.user.deleteMany({
    where: { email: { startsWith: TEST_EMAIL_PREFIX } },
  });
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' session.service adversarial suite');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanupTestUsers();

  // ─── 1. hashRefreshToken ────────────────────────────────────
  console.log('── 1. hashRefreshToken ──');
  {
    const t = fakeJwt('a');
    const h1 = hashRefreshToken(t);
    const h2 = hashRefreshToken(t);
    expectEq('hash is deterministic', h1 === h2, true);
    expectEq('hash is 64-char hex (sha256)', h1.length, 64);
    expectEq('hash is hex only', /^[0-9a-f]+$/.test(h1), true);
    expectEq('hash ≠ raw token', h1 === t, false);
  }
  {
    const h1 = hashRefreshToken(fakeJwt('a'));
    const h2 = hashRefreshToken(fakeJwt('b'));
    expectEq('different tokens → different hashes', h1 === h2, false);
  }

  // ─── 2. createSession ───────────────────────────────────────
  console.log('\n── 2. createSession ──');
  {
    const user = await createTestUser('create');
    const raw = fakeJwt('create-token');
    const expires = futureDate();
    const session = await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: 'TestAgent/1.0',
      ipAddress: '1.2.3.4',
      expiresAt: expires,
    });
    expectTruthy('returns id', session.id);
    expectEq('userId preserved', session.userId, user.id);
    expectEq('userAgent preserved', session.userAgent, 'TestAgent/1.0');
    expectEq('ipAddress preserved', session.ipAddress, '1.2.3.4');
    expectEq('expiresAt preserved', session.expiresAt.getTime(), expires.getTime());
    expectEq('revokedAt is null', session.revokedAt, null);

    // Verify DB stores hash, not raw
    const row = await prisma.session.findUnique({ where: { id: session.id } });
    expectEq('DB does not contain raw token', row?.refreshToken === raw, false);
    expectEq('DB contains HMAC hash', row?.refreshToken, hashRefreshToken(raw));
  }
  {
    const user = await createTestUser('create-null-fields');
    const session = await createSession({
      userId: user.id,
      refreshToken: fakeJwt('t'),
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    expectEq('userAgent can be null', session.userAgent, null);
    expectEq('ipAddress can be null', session.ipAddress, null);
  }
  {
    let threw = false;
    try {
      await createSession({
        userId: '',
        refreshToken: fakeJwt('t'),
        userAgent: null,
        ipAddress: null,
        expiresAt: futureDate(),
      });
    } catch (e) { threw = e instanceof SessionError; }
    expectEq('empty userId → SessionError', threw, true);
  }
  {
    let threw = false;
    try {
      await createSession({
        userId: 'whatever',
        refreshToken: fakeJwt('t'),
        userAgent: null,
        ipAddress: null,
        expiresAt: new Date('garbage'),
      });
    } catch (e) { threw = e instanceof SessionError; }
    expectEq('invalid Date → SessionError', threw, true);
  }

  // ─── 3. findActiveByRawToken ────────────────────────────────
  console.log('\n── 3. findActiveByRawToken ──');
  {
    const user = await createTestUser('find');
    const raw = fakeJwt('find-token');
    const created = await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    const found = await findActiveByRawToken(raw);
    expectTruthy('finds active session', found);
    expectEq('returns correct id', found?.id, created.id);
  }
  {
    const found = await findActiveByRawToken(fakeJwt('never-existed'));
    expectEq('unknown token → null', found, null);
  }
  {
    const user = await createTestUser('revoked');
    const raw = fakeJwt('revoked-token');
    const created = await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await revokeSession(created.id);
    const found = await findActiveByRawToken(raw);
    expectEq('revoked session → null', found, null);
  }
  {
    const user = await createTestUser('expired');
    const raw = fakeJwt('expired-token');
    await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: pastDate(),
    });
    const found = await findActiveByRawToken(raw);
    expectEq('expired session → null', found, null);
  }

  // ─── 4. rotateSession happy path ────────────────────────────
  console.log('\n── 4. rotateSession — happy path ──');
  {
    const user = await createTestUser('rotate');
    const oldRaw = fakeJwt('rotate-old');
    const newRaw = fakeJwt('rotate-new');
    await createSession({
      userId: user.id,
      refreshToken: oldRaw,
      userAgent: 'AgentA',
      ipAddress: '1.1.1.1',
      expiresAt: futureDate(),
    });
    const result = await rotateSession({
      oldRefreshToken: oldRaw,
      newRefreshToken: newRaw,
      newExpiresAt: futureDate(),
      userAgent: 'AgentB',
      ipAddress: '2.2.2.2',
    });
    expectEq('returns correct userId', result.userId, user.id);
    expectTruthy('returns newSessionId', result.newSessionId);

    const oldCheck = await findActiveByRawToken(oldRaw);
    expectEq('old token no longer active', oldCheck, null);

    const newCheck = await findActiveByRawToken(newRaw);
    expectTruthy('new token active', newCheck);
    expectEq('new session belongs to user', newCheck?.userId, user.id);
    expectEq('new session userAgent updated', newCheck?.userAgent, 'AgentB');
  }

  // ─── 5. rotateSession reuse detection ───────────────────────
  console.log('\n── 5. rotateSession — reuse detection ──');
  {
    const user = await createTestUser('reuse');
    const t1 = fakeJwt('reuse-1');
    const t2 = fakeJwt('reuse-2');
    const t3 = fakeJwt('reuse-3');
    await createSession({
      userId: user.id,
      refreshToken: t1,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    // First rotation: legitimate
    await rotateSession({
      oldRefreshToken: t1,
      newRefreshToken: t2,
      newExpiresAt: futureDate(),
      userAgent: null,
      ipAddress: null,
    });
    // Second use of t1: reuse!
    await expectErr(
      'reusing rotated token → REUSE_DETECTED',
      () => rotateSession({
        oldRefreshToken: t1,
        newRefreshToken: t3,
        newExpiresAt: futureDate(),
        userAgent: null,
        ipAddress: null,
      }),
      'REUSE_DETECTED'
    );
    // Now t2 should also be revoked (all user's sessions nuked)
    const t2Active = await findActiveByRawToken(t2);
    expectEq('after reuse: subsequent token also revoked', t2Active, null);
  }

  // ─── 6. rotateSession invalid / expired ─────────────────────
  console.log('\n── 6. rotateSession — invalid / expired ──');
  {
    await expectErr(
      'unknown token → INVALID_SESSION',
      () => rotateSession({
        oldRefreshToken: fakeJwt('never-issued'),
        newRefreshToken: fakeJwt('x'),
        newExpiresAt: futureDate(),
        userAgent: null,
        ipAddress: null,
      }),
      'INVALID_SESSION'
    );
  }
  {
    const user = await createTestUser('rot-expired');
    const oldRaw = fakeJwt('exp-old');
    await createSession({
      userId: user.id,
      refreshToken: oldRaw,
      userAgent: null,
      ipAddress: null,
      expiresAt: pastDate(),
    });
    await expectErr(
      'expired session → SESSION_EXPIRED',
      () => rotateSession({
        oldRefreshToken: oldRaw,
        newRefreshToken: fakeJwt('exp-new'),
        newExpiresAt: futureDate(),
        userAgent: null,
        ipAddress: null,
      }),
      'SESSION_EXPIRED'
    );
  }

  // ─── 7. revokeByRawToken ────────────────────────────────────
  console.log('\n── 7. revokeByRawToken ──');
  {
    const user = await createTestUser('revoke-by-token');
    const raw = fakeJwt('revoke-by-token-x');
    await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await revokeByRawToken(raw);
    const check = await findActiveByRawToken(raw);
    expectEq('revoked by token → null', check, null);
  }
  {
    // Idempotent — revoking twice is fine
    const user = await createTestUser('revoke-idem');
    const raw = fakeJwt('idem');
    await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await expectOk('revokeByRawToken is idempotent', async () => {
      await revokeByRawToken(raw);
      await revokeByRawToken(raw);
    });
  }

  // ─── 8. revokeAllForUser ────────────────────────────────────
  console.log('\n── 8. revokeAllForUser ──');
  {
    const user = await createTestUser('revoke-all');
    const a = fakeJwt('ra-a');
    const b = fakeJwt('ra-b');
    const c = fakeJwt('ra-c');
    for (const t of [a, b, c]) {
      await createSession({
        userId: user.id,
        refreshToken: t,
        userAgent: null,
        ipAddress: null,
        expiresAt: futureDate(),
      });
    }
    const count = await revokeAllForUser(user.id);
    expectEq('reports 3 revoked', count, 3);
    expectEq('a revoked', await findActiveByRawToken(a), null);
    expectEq('b revoked', await findActiveByRawToken(b), null);
    expectEq('c revoked', await findActiveByRawToken(c), null);
  }
  {
    // Isolation: user B's sessions not touched
    const uA = await createTestUser('iso-a');
    const uB = await createTestUser('iso-b');
    const tA = fakeJwt('iso-a-t');
    const tB = fakeJwt('iso-b-t');
    await createSession({
      userId: uA.id, refreshToken: tA, userAgent: null, ipAddress: null, expiresAt: futureDate(),
    });
    await createSession({
      userId: uB.id, refreshToken: tB, userAgent: null, ipAddress: null, expiresAt: futureDate(),
    });
    await revokeAllForUser(uA.id);
    expectEq('user A sessions revoked', await findActiveByRawToken(tA), null);
    expectTruthy('user B sessions intact', await findActiveByRawToken(tB));
  }

  // ─── 9. Concurrency ─────────────────────────────────────────
  console.log('\n── 9. Concurrency ──');
  {
    const user = await createTestUser('race');
    const oldRaw = fakeJwt('race-old');
    await createSession({
      userId: user.id,
      refreshToken: oldRaw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });

    const results = await Promise.allSettled([
      rotateSession({
        oldRefreshToken: oldRaw,
        newRefreshToken: fakeJwt('race-new-1'),
        newExpiresAt: futureDate(),
        userAgent: null,
        ipAddress: null,
      }),
      rotateSession({
        oldRefreshToken: oldRaw,
        newRefreshToken: fakeJwt('race-new-2'),
        newExpiresAt: futureDate(),
        userAgent: null,
        ipAddress: null,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
    const rejected = results.filter((r) => r.status === 'rejected').length;
    expectEq('exactly one rotation succeeds', fulfilled, 1);
    expectEq('exactly one rotation fails', rejected, 1);
    const rejection = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
    if (rejection) {
      const code = (rejection.reason as SessionError).code;
      expectEq('loser sees REUSE_DETECTED', code, 'REUSE_DETECTED');
    } else {
      fail('loser sees REUSE_DETECTED', 'no rejection captured');
    }
  }

  // ─── 10. cleanupExpiredSessions ─────────────────────────────
  console.log('\n── 10. cleanupExpiredSessions ──');
  {
    const user = await createTestUser('cleanup');
    const expired = fakeJwt('cleanup-expired');
    const active = fakeJwt('cleanup-active');
    await createSession({
      userId: user.id,
      refreshToken: expired,
      userAgent: null,
      ipAddress: null,
      expiresAt: pastDate(60_000),
    });
    await createSession({
      userId: user.id,
      refreshToken: active,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    const removed = await cleanupExpiredSessions();
    expectEq('cleanup removed at least 1', removed >= 1, true);
    const activeStillThere = await findActiveByRawToken(active);
    expectTruthy('active session untouched', activeStillThere);
  }

  // ─── 11. rotatedAt vs revokedAt distinction ─────────────────
  console.log('\n── 11. rotatedAt vs revokedAt ──');

  {
    // Fresh session has both timestamps null
    const user = await createTestUser('ts-fresh');
    const raw = fakeJwt('ts-fresh-token');
    const created = await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    expectEq('fresh: rotatedAt null in return', created.rotatedAt, null);
    expectEq('fresh: revokedAt null in return', created.revokedAt, null);

    const row = await prisma.session.findUnique({ where: { id: created.id } });
    expectEq('fresh: rotatedAt null in DB', row?.rotatedAt, null);
    expectEq('fresh: revokedAt null in DB', row?.revokedAt, null);
  }

  {
    // Rotation sets BOTH revokedAt and rotatedAt on the old row
    const user = await createTestUser('ts-rotate');
    const oldRaw = fakeJwt('ts-rotate-old');
    await createSession({
      userId: user.id,
      refreshToken: oldRaw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await rotateSession({
      oldRefreshToken: oldRaw,
      newRefreshToken: fakeJwt('ts-rotate-new'),
      newExpiresAt: futureDate(),
      userAgent: null,
      ipAddress: null,
    });
    const row = await prisma.session.findUnique({
      where: { refreshToken: hashRefreshToken(oldRaw) },
    });
    expectTruthy('rotated session has revokedAt set', row?.revokedAt);
    expectTruthy('rotated session has rotatedAt set', row?.rotatedAt);
  }

  {
    // Explicit logout does NOT set rotatedAt
    const user = await createTestUser('ts-revoke');
    const raw = fakeJwt('ts-revoke-token');
    await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await revokeByRawToken(raw);
    const row = await prisma.session.findUnique({
      where: { refreshToken: hashRefreshToken(raw) },
    });
    expectTruthy('revoked session has revokedAt set', row?.revokedAt);
    expectEq('revoked session has rotatedAt null (not a rotation)', row?.rotatedAt, null);
  }

  {
    // Revoked-by-logout token → INVALID_SESSION, NOT REUSE_DETECTED
    const user = await createTestUser('ts-logout-refresh');
    const raw = fakeJwt('ts-logout-refresh-token');
    await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await revokeByRawToken(raw);
    await expectErr(
      'explicit revoke → INVALID_SESSION (not REUSE_DETECTED)',
      () => rotateSession({
        oldRefreshToken: raw,
        newRefreshToken: fakeJwt('ts-new-after-logout'),
        newExpiresAt: futureDate(),
        userAgent: null,
        ipAddress: null,
      }),
      'INVALID_SESSION'
    );
  }

  {
    // revokeAllForUser → INVALID_SESSION, NOT REUSE_DETECTED
    const user = await createTestUser('ts-revokeall-refresh');
    const raw = fakeJwt('ts-revokeall-refresh-token');
    await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await revokeAllForUser(user.id);
    await expectErr(
      'revokeAllForUser → INVALID_SESSION (not REUSE_DETECTED)',
      () => rotateSession({
        oldRefreshToken: raw,
        newRefreshToken: fakeJwt('ts-new-after-revokeall'),
        newExpiresAt: futureDate(),
        userAgent: null,
        ipAddress: null,
      }),
      'INVALID_SESSION'
    );
  }

  {
    // revokeSession (by id) → INVALID_SESSION, NOT REUSE_DETECTED
    const user = await createTestUser('ts-revokeid-refresh');
    const raw = fakeJwt('ts-revokeid-refresh-token');
    const created = await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await revokeSession(created.id);
    await expectErr(
      'revokeSession(id) → INVALID_SESSION (not REUSE_DETECTED)',
      () => rotateSession({
        oldRefreshToken: raw,
        newRefreshToken: fakeJwt('ts-new-after-revokeid'),
        newExpiresAt: futureDate(),
        userAgent: null,
        ipAddress: null,
      }),
      'INVALID_SESSION'
    );
  }

  {
    // Revoke-all does NOT touch rotatedAt on the rows it revokes
    const user = await createTestUser('ts-revokeall-rotatedat');
    const raw = fakeJwt('ts-ra-rotated');
    const created = await createSession({
      userId: user.id,
      refreshToken: raw,
      userAgent: null,
      ipAddress: null,
      expiresAt: futureDate(),
    });
    await revokeAllForUser(user.id);
    const row = await prisma.session.findUnique({ where: { id: created.id } });
    expectTruthy('revokeAllForUser set revokedAt', row?.revokedAt);
    expectEq('revokeAllForUser left rotatedAt null', row?.rotatedAt, null);
  }

  // ─── 12. Error class structure ──────────────────────────────
  console.log('\n── 12. SessionError ──');
  {
    const e = new SessionError('REUSE_DETECTED', 'msg');
    expectEq('has code', e.code, 'REUSE_DETECTED');
    expectEq('name is SessionError', e.name, 'SessionError');
    expectEq('instanceof Error', e instanceof Error, true);
  }

  // ─── Report ─────────────────────────────────────────────────
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanupTestUsers();
  await prisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
};

main().catch(async (err) => {
  console.error('Suite crashed:', err);
  try { await cleanupTestUsers(); } catch { /* ignore */ }
  await prisma.$disconnect();
  process.exit(1);
});
