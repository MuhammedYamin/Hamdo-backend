import 'dotenv/config';
process.env.EMAIL_PROVIDERS = 'null'; // no real email before supertest import

import request from 'supertest';
import app from '../app.js';
import { prisma } from '../lib/prisma.js';

// ═══════════════════════════════════════════════════════════════
// Mock Turnstile before app runs — same trick as auth.service test
// ═══════════════════════════════════════════════════════════════

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url).includes('challenges.cloudflare.com')) {
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return realFetch(url as never, init as never);
}) as typeof fetch;

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;
const fmt = (n: number): string => n.toString().padStart(2, '0');
const pass = (label: string): void => { passed++; console.log(`[${fmt(passed + failed)}] PASS  ${label}`); };
const fail = (label: string, detail: string): void => { failed++; console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`); };

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const expectTruthy = (label: string, value: unknown): void => {
  if (value) pass(label);
  else fail(label, `expected truthy, got ${JSON.stringify(value)}`);
};

const PREFIX = '__test_e2e_';
const uniqueEmail = (label: string): string =>
  `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;

const cleanup = async (): Promise<void> => {
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
};

const fetchOtp = async (email: string): Promise<string> => {
  const row = await prisma.user.findUnique({ where: { email } });
  if (!row?.emailVerificationToken) throw new Error('no OTP');
  return row.emailVerificationToken;
};

const baseRegister = (label: string) => ({
  email: uniqueEmail(label),
  password: 'correct-horse-battery',
  name: 'E2E User',
  phone: '+919876543210',
  turnstileToken: 'any-token',
});

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' auth E2E suite — HTTP via supertest');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();

  // ─── 1. Health check ───────────────────────────────────────
  console.log('── 1. Health ──');
  {
    const res = await request(app).get('/health');
    expectEq('GET /health → 200', res.status, 200);
    expectEq('status OK', res.body.status, 'OK');
  }

  // ─── 2. Register happy path ────────────────────────────────
  console.log('\n── 2. POST /api/auth/register ──');
  let registeredAccessToken = '';
  let registeredRefreshToken = '';
  let registeredUserId = '';
  let registeredEmail = '';

  {
    const reg = baseRegister('happy');
    registeredEmail = reg.email;
    const res = await request(app).post('/api/auth/register').send(reg);
    expectEq('register → 201', res.status, 201);
    expectTruthy('data.accessToken present', res.body.data?.accessToken);
    expectTruthy('data.refreshToken present', res.body.data?.refreshToken);
    expectEq('data.user.email matches', res.body.data?.user?.email, reg.email);
    expectEq('data.user.emailVerified false', res.body.data?.user?.emailVerified, false);
    registeredAccessToken = res.body.data.accessToken;
    registeredRefreshToken = res.body.data.refreshToken;
    registeredUserId = res.body.data.user.id;
  }

  // ─── 3. Register validation ────────────────────────────────
  console.log('\n── 3. Register validation ──');
  {
    const res = await request(app).post('/api/auth/register').send({
      email: 'not-an-email',
      password: 'short',
      name: '',
      phone: 'abc',
      turnstileToken: '',
    });
    expectEq('invalid register → 400', res.status, 400);
    expectEq('validation error code', res.body.code, 'VALIDATION_ERROR');
    expectTruthy('issues array present', Array.isArray(res.body.issues));
  }
  {
    const reg = baseRegister('dupe');
    await request(app).post('/api/auth/register').send(reg);
    const res = await request(app).post('/api/auth/register').send({
      ...reg,
      email: reg.email,
      name: 'Other',
    });
    expectEq('duplicate email → 409', res.status, 409);
    expectEq('EMAIL_TAKEN code', res.body.code, 'EMAIL_TAKEN');
  }

  // ─── 4. Login happy path ───────────────────────────────────
  console.log('\n── 4. POST /api/auth/login ──');
  {
    const res = await request(app).post('/api/auth/login').send({
      email: registeredEmail,
      password: 'correct-horse-battery',
      turnstileToken: 'tok',
    });
    expectEq('login → 200', res.status, 200);
    expectTruthy('accessToken present', res.body.data?.accessToken);
    expectTruthy('refreshToken present', res.body.data?.refreshToken);
    expectEq('user email matches', res.body.data?.user?.email, registeredEmail);
  }
  {
    const res = await request(app).post('/api/auth/login').send({
      email: registeredEmail,
      password: 'wrong-password',
      turnstileToken: 'tok',
    });
    expectEq('wrong password → 401', res.status, 401);
    expectEq('INVALID_CREDENTIALS code', res.body.code, 'INVALID_CREDENTIALS');
  }
  {
    const res = await request(app).post('/api/auth/login').send({
      email: uniqueEmail('never'),
      password: 'anything',
      turnstileToken: 'tok',
    });
    expectEq('unknown email → 401 (not 404)', res.status, 401);
    expectEq('same error as wrong password', res.body.code, 'INVALID_CREDENTIALS');
  }

  // ─── 5. GET /me without auth ───────────────────────────────
  console.log('\n── 5. Auth required ──');
  {
    const res = await request(app).get('/api/auth/me');
    expectEq('no token → 401', res.status, 401);
    expectEq('MISSING_TOKEN code', res.body.code, 'MISSING_TOKEN');
  }
  {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer garbage');
    expectEq('bad token → 401', res.status, 401);
    expectEq('INVALID_TOKEN code', res.body.code, 'INVALID_TOKEN');
  }

  // ─── 6. GET /me with auth ──────────────────────────────────
  console.log('\n── 6. GET /api/auth/me ──');
  {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`);
    expectEq('me → 200', res.status, 200);
    expectEq('returns own user', res.body.data?.id, registeredUserId);
    expectEq('no passwordHash in response', 'passwordHash' in (res.body.data ?? {}), false);
  }

  // ─── 7. PATCH /me ──────────────────────────────────────────
  console.log('\n── 7. PATCH /api/auth/me ──');
  {
    const res = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ name: 'Updated Name', gender: 'male', dob: '15-06-1995' });
    expectEq('patch → 200', res.status, 200);
    expectEq('name updated', res.body.data?.name, 'Updated Name');
    expectEq('gender updated', res.body.data?.gender, 'male');
    expectEq('dob in DD-MM-YYYY on output', res.body.data?.dob, '15-06-1995');
  }
  {
    const res = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ gender: 'not-a-gender' });
    expectEq('invalid gender → 400', res.status, 400);
    expectEq('VALIDATION_ERROR', res.body.code, 'VALIDATION_ERROR');
  }
  {
    // Bio set
    const res = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ bio: 'Learning Fiqh and Hadith' });
    expectEq('bio set → 200', res.status, 200);
    expectEq('bio stored', res.body.data?.bio, 'Learning Fiqh and Hadith');
    expectEq('isPremium defaults false', res.body.data?.isPremium, false);
  }
  {
    // Bio clear via empty string
    const res = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ bio: '' });
    expectEq('bio cleared via empty string', res.body.data?.bio, null);
  }
  {
    // Bio clear via null
    await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ bio: 'Set again' });
    const res = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ bio: null });
    expectEq('bio cleared via null', res.body.data?.bio, null);
  }
  {
    // Phone clear via HTTP (this is the bug fix)
    await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ phone: '+919999999999' });
    const res = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ phone: null });
    expectEq('phone cleared via null over HTTP', res.body.data?.phone, null);
  }
  {
    // Bio with HTML rejected
    const res = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ bio: '<script>alert(1)</script>' });
    expectEq('bio with HTML → 400', res.status, 400);
    expectEq('VALIDATION_ERROR code', res.body.code, 'VALIDATION_ERROR');
  }

  // ─── 8. Verify email ───────────────────────────────────────
  console.log('\n── 8. POST /api/auth/verify-email ──');
  {
    // OTP is now generated on-demand via resend, not at registration.
    await request(app)
      .post('/api/auth/resend-verification')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({});
    const otp = await fetchOtp(registeredEmail);
    const res = await request(app)
      .post('/api/auth/verify-email')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ otp });
    expectEq('verify → 200', res.status, 200);
    expectEq('emailVerified true now', res.body.data?.user?.emailVerified, true);
    expectTruthy('fresh access token issued', res.body.data?.accessToken);
  }
  {
    const res = await request(app)
      .post('/api/auth/verify-email')
      .set('Authorization', `Bearer ${registeredAccessToken}`)
      .send({ otp: '000000' });
    // Idempotent — already verified, should succeed
    expectEq('already verified → 200', res.status, 200);
  }

  // ─── 9. Refresh ────────────────────────────────────────────
  console.log('\n── 9. POST /api/auth/refresh ──');
  let newRefreshToken = '';
  {
    const res = await request(app).post('/api/auth/refresh').send({
      refreshToken: registeredRefreshToken,
    });
    expectEq('refresh → 200', res.status, 200);
    expectTruthy('new access token', res.body.data?.accessToken);
    expectTruthy('rotated refresh token', res.body.data?.refreshToken);
    expectEq('refresh token changed', res.body.data?.refreshToken === registeredRefreshToken, false);
    newRefreshToken = res.body.data.refreshToken;
  }
  {
    const res = await request(app).post('/api/auth/refresh').send({
      refreshToken: registeredRefreshToken, // old, already rotated
    });
    expectEq('reuse old token → 401', res.status, 401);
    expectEq('REUSE_DETECTED code', res.body.code, 'REUSE_DETECTED');
  }

  // ─── 10. Forgot / reset password ───────────────────────────
  console.log('\n── 10. Forgot / reset password ──');
  {
    const res = await request(app).post('/api/auth/forgot-password').send({
      email: registeredEmail,
      turnstileToken: 'tok',
    });
    expectEq('forgot → 200', res.status, 200);
    expectEq('always says success', res.body.data?.success, true);
  }
  {
    const res = await request(app).post('/api/auth/forgot-password').send({
      email: uniqueEmail('never-existed'),
      turnstileToken: 'tok',
    });
    expectEq('unknown email → 200 (no enumeration)', res.status, 200);
  }

  // ─── 11. Logout ────────────────────────────────────────────
  console.log('\n── 11. POST /api/auth/logout ──');
  {
    const res = await request(app).post('/api/auth/logout').send({
      refreshToken: newRefreshToken,
    });
    expectEq('logout → 200', res.status, 200);
    expectEq('success true', res.body.data?.success, true);
  }
  {
    const res = await request(app).post('/api/auth/refresh').send({
      refreshToken: newRefreshToken,
    });
    expectEq('refresh after logout → 401', res.status, 401);
  }

  // ─── 12. Logout all ────────────────────────────────────────
  console.log('\n── 12. POST /api/auth/logout-all ──');
  {
    // Login twice to create two sessions
    const l1 = await request(app).post('/api/auth/login').send({
      email: registeredEmail, password: 'correct-horse-battery', turnstileToken: 't',
    });
    const l2 = await request(app).post('/api/auth/login').send({
      email: registeredEmail, password: 'correct-horse-battery', turnstileToken: 't',
    });
    const res = await request(app)
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${l1.body.data.accessToken}`);
    expectEq('logout-all → 200', res.status, 200);
    expectEq('revoked count ≥ 2', res.body.data?.revoked >= 2, true);
    // Both refresh tokens should now be dead
    const r1 = await request(app).post('/api/auth/refresh').send({ refreshToken: l1.body.data.refreshToken });
    const r2 = await request(app).post('/api/auth/refresh').send({ refreshToken: l2.body.data.refreshToken });
    expectEq('first session dead', r1.status, 401);
    expectEq('second session dead', r2.status, 401);
  }

  // ─── 13. Rate limiting on register ─────────────────────────
  console.log('\n── 13. Rate limit ──');
  {
    let last429 = 0;
    for (let i = 0; i < 7; i++) {
      const res = await request(app).post('/api/auth/register').send(baseRegister(`rl-${i}`));
      if (res.status === 429) last429++;
    }
    expectEq('register rate limiter fired', last429 > 0, true);
  }

  console.log('\n══════════════════════════════════════════════════════════');
  console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();
  await prisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
};

main().catch(async (err) => {
  console.error('Suite crashed:', err);
  try { await cleanup(); } catch { /* ignore */ }
  try { await prisma.$disconnect(); } catch { /* ignore */ }
  process.exit(1);
});
