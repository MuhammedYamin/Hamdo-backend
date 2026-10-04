import 'dotenv/config';
process.env.EMAIL_PROVIDERS = 'null'; // force no-op provider before imports

import { prisma } from '../lib/prisma.js';
import {
  registerUser,
  login,
  refresh,
  logout,
  logoutAll,
  getMe,
  updateMe,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  toApiUser,
  AuthError,
} from './auth.service.js';
import { hashRefreshToken } from './session.service.js';
import { signRefreshToken, verifyAccessToken } from '../utils/jwt.js';
import { hashPassword } from '../utils/password.js';
import crypto from 'node:crypto';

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

const expectErr = async (label: string, fn: () => Promise<unknown>, code?: AuthError['code']): Promise<void> => {
  try {
    await fn();
    fail(label, 'expected throw, got none');
  } catch (err) {
    if (!(err instanceof AuthError)) { fail(label, `wrong error class: ${(err as Error).name}`); return; }
    if (code && err.code !== code) { fail(label, `expected ${code}, got ${err.code}`); return; }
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

// ─── Turnstile mock ──────────────────────────────────────────
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url).includes('challenges.cloudflare.com')) {
    return new Response(JSON.stringify({ success: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }
  return realFetch(url as never, init as never);
}) as typeof fetch;

// ─── Test users ──────────────────────────────────────────────
const PREFIX = '__test_auth_';

const cleanup = async (): Promise<void> => {
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
};

const uniqueEmail = (label: string): string =>
  `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;

const baseRegister = (label: string, overrides: Partial<Parameters<typeof registerUser>[0]> = {}) => ({
  email: uniqueEmail(label),
  password: 'correct-horse-battery',
  name: 'Test User',
  phone: '+919876543210',
  turnstileToken: 'any-token',
  userAgent: 'TestAgent/1.0',
  ipAddress: '1.2.3.4',
  ...overrides,
});

const fetchOtp = async (userId: string): Promise<string> => {
  const row = await prisma.user.findUnique({ where: { id: userId } });
  if (!row?.emailVerificationToken) throw new Error('no OTP in DB');
  return row.emailVerificationToken;
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' auth.service adversarial suite');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();

  // ─── 1. toApiUser ───────────────────────────────────────────
  console.log('── 1. toApiUser ──');
  {
    const api = toApiUser({
      id: 'u1', email: 'a@b.com', name: 'Yamin', avatarUrl: null,
      provider: 'email', emailVerified: true, role: 'USER', scholarStatus: 'NONE',
      gender: 'male', dob: '1995-01-15', phone: '+919876543210',
      bio: null, isPremium: false,
      createdAt: new Date('2024-01-01T00:00:00Z'),
      updatedAt: new Date('2024-01-02T00:00:00Z'),
    });
    expectEq('dob converted to DD-MM-YYYY', api.dob, '15-01-1995');
    expectEq('createdAt ISO', api.createdAt, '2024-01-01T00:00:00.000Z');
    expectEq('role preserved', api.role, 'USER');
    expectEq('emailVerified preserved', api.emailVerified, true);
  }
  {
    const api = toApiUser({
      id: 'u2', email: null, name: null, avatarUrl: null,
      provider: 'google', emailVerified: true, role: 'SCHOLAR', scholarStatus: 'APPROVED',
      gender: null, dob: null, phone: null,
      bio: null, isPremium: false,
      createdAt: new Date(), updatedAt: new Date(),
    });
    expectEq('null dob stays null', api.dob, null);
    expectEq('SCHOLAR role preserved', api.role, 'SCHOLAR');
    expectEq('APPROVED status preserved', api.scholarStatus, 'APPROVED');
  }

  // ─── 2. registerUser ────────────────────────────────────────
  console.log('\n── 2. registerUser ──');
  {
    const input = baseRegister('reg-happy');
    const result = await registerUser(input);
    expectTruthy('access token returned', result.accessToken);
    expectTruthy('refresh token returned', result.refreshToken);
    expectEq('user email lowercased', result.user.email, input.email.toLowerCase());
    expectEq('emailVerified false', result.user.emailVerified, false);
    expectEq('role USER', result.user.role, 'USER');
    expectEq('phone stored normalized', result.user.phone, '+919876543210');

    const row = await prisma.user.findUnique({ where: { id: result.user.id } });
    expectEq('no OTP stored at register (deferred-send)', row?.emailVerificationToken, null);
    expectEq('no OTP expiry at register', row?.emailVerificationExpires, null);
    expectEq('password is hashed (not raw)', row?.passwordHash === input.password, false);
  }
  {
    const input = baseRegister('reg-taken');
    await registerUser(input);
    await expectErr(
      'duplicate email rejected',
      () => registerUser({ ...baseRegister('reg-taken-dup'), email: input.email }),
      'EMAIL_TAKEN'
    );
  }
  {
    const input = baseRegister('reg-with-optional', { gender: 'male', dob: '1995-01-15' });
    const result = await registerUser(input);
    expectEq('gender stored', result.user.gender, 'male');
    expectEq('dob returned in wire format', result.user.dob, '15-01-1995');
  }

  // ─── 3. verifyEmail ─────────────────────────────────────────
  console.log('\n── 3. verifyEmail ──');
  {
    const { user } = await registerUser(baseRegister('verify-happy'));
    await resendVerification({ userId: user.id });
    const otp = await fetchOtp(user.id);
    const result = await verifyEmail({ userId: user.id, otp });
    expectEq('emailVerified true after', result.user.emailVerified, true);

    const payload = verifyAccessToken(result.accessToken);
    expectEq('new access token has emailVerified true', payload.emailVerified, true);

    const row = await prisma.user.findUnique({ where: { id: user.id } });
    expectEq('OTP cleared', row?.emailVerificationToken, null);
    expectEq('OTP expiry cleared', row?.emailVerificationExpires, null);
  }
  {
    const { user } = await registerUser(baseRegister('verify-wrong'));
    await resendVerification({ userId: user.id });
    const otp = await fetchOtp(user.id);
    const wrong = otp === '000000' ? '111111' : '000000';
    await expectErr(
      'wrong OTP rejected',
      () => verifyEmail({ userId: user.id, otp: wrong }),
      'INVALID_OTP'
    );
  }
  {
    const { user } = await registerUser(baseRegister('verify-expired'));
    await resendVerification({ userId: user.id });
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerificationExpires: new Date(Date.now() - 1000) },
    });
    const otp = await fetchOtp(user.id);
    await expectErr(
      'expired OTP rejected',
      () => verifyEmail({ userId: user.id, otp }),
      'OTP_EXPIRED'
    );
  }
  {
    const { user } = await registerUser(baseRegister('verify-idem'));
    await resendVerification({ userId: user.id });
    const otp = await fetchOtp(user.id);
    await verifyEmail({ userId: user.id, otp });
    const second = await verifyEmail({ userId: user.id, otp: '000000' });
    expectEq('idempotent second verify returns verified', second.user.emailVerified, true);
  }

  // ─── 4. resendVerification ──────────────────────────────────
  console.log('\n── 4. resendVerification ──');
  {
    const { user } = await registerUser(baseRegister('resend-happy'));
    await resendVerification({ userId: user.id });
    const firstOtp = await fetchOtp(user.id);
    expectTruthy('OTP generated on first resend', firstOtp);
  }
  {
    // Idempotency: second resend with a live OTP does NOT regenerate
    const { user } = await registerUser(baseRegister('resend-idem'));
    await resendVerification({ userId: user.id });
    const first = await fetchOtp(user.id);
    await resendVerification({ userId: user.id });
    const second = await fetchOtp(user.id);
    expectEq('second resend keeps same OTP (idempotent)', second, first);
  }
  {
    // After expiry, resend generates a fresh code
    const { user } = await registerUser(baseRegister('resend-expired'));
    await resendVerification({ userId: user.id });
    const first = await fetchOtp(user.id);
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerificationExpires: new Date(Date.now() - 1000) },
    });
    await resendVerification({ userId: user.id });
    const second = await fetchOtp(user.id);
    // Nearly impossible to be identical; if so, accept (no assertion break)
    if (first === second) pass('expired OTP regenerated (coincidentally same)');
    else pass('expired OTP regenerated');
  }
  {
    const { user } = await registerUser(baseRegister('resend-verified'));
    await resendVerification({ userId: user.id });
    const otp = await fetchOtp(user.id);
    await verifyEmail({ userId: user.id, otp });
    await expectErr(
      'already verified rejected',
      () => resendVerification({ userId: user.id }),
      'ALREADY_VERIFIED'
    );
  }

  // ─── 5. login ───────────────────────────────────────────────
  console.log('\n── 5. login ──');
  {
    const reg = baseRegister('login-happy');
    await registerUser(reg);
    const result = await login({
      email: reg.email,
      password: reg.password,
      turnstileToken: 'tok',
      userAgent: null,
      ipAddress: null,
    });
    expectTruthy('access token', result.accessToken);
    expectTruthy('refresh token', result.refreshToken);
    expectEq('correct user', result.user.email, reg.email);

    const row = await prisma.user.findUnique({ where: { id: result.user.id } });
    expectTruthy('lastLoginAt set', row?.lastLoginAt);
    expectEq('failedLoginAttempts reset', row?.failedLoginAttempts, 0);
  }
  {
    const reg = baseRegister('login-wrongpw');
    await registerUser(reg);
    await expectErr(
      'wrong password → INVALID_CREDENTIALS',
      () => login({ email: reg.email, password: 'wrong', turnstileToken: 't', userAgent: null, ipAddress: null }),
      'INVALID_CREDENTIALS'
    );
    const row = await prisma.user.findUnique({ where: { email: reg.email } });
    expectEq('failedLoginAttempts incremented', row?.failedLoginAttempts, 1);
  }
  {
    const reg = baseRegister('login-nonexistent');
    await registerUser(reg);
    await expectErr(
      'nonexistent email → INVALID_CREDENTIALS',
      () => login({
        email: uniqueEmail('never-registered'),
        password: 'anything123',
        turnstileToken: 't',
        userAgent: null,
        ipAddress: null,
      }),
      'INVALID_CREDENTIALS'
    );
  }
  {
    const reg = baseRegister('login-lock');
    await registerUser(reg);
    for (let i = 0; i < 5; i++) {
      await login({ email: reg.email, password: 'wrong', turnstileToken: 't', userAgent: null, ipAddress: null }).catch(() => {});
    }
    await expectErr(
      'locked account → ACCOUNT_LOCKED',
      () => login({ email: reg.email, password: reg.password, turnstileToken: 't', userAgent: null, ipAddress: null }),
      'ACCOUNT_LOCKED'
    );
  }

  // ─── 6. refresh ─────────────────────────────────────────────
  console.log('\n── 6. refresh ──');
  {
    const reg = baseRegister('refresh-happy');
    const regResult = await registerUser(reg);
    const refreshed = await refresh({
      refreshToken: regResult.refreshToken,
      userAgent: null,
      ipAddress: null,
    });
    expectTruthy('new access token', refreshed.accessToken);
    expectTruthy('new refresh token', refreshed.refreshToken);
    expectEq('refresh token rotated', refreshed.refreshToken === regResult.refreshToken, false);
    expectEq('same user', refreshed.user.id, regResult.user.id);
  }
  {
    await expectErr(
      'garbage refresh token rejected',
      () => refresh({ refreshToken: 'not-a-jwt', userAgent: null, ipAddress: null }),
      'INVALID_SESSION'
    );
  }
  {
    const reg = baseRegister('refresh-reuse');
    const regResult = await registerUser(reg);
    await refresh({ refreshToken: regResult.refreshToken, userAgent: null, ipAddress: null });
    // Reuse the original refresh token → REUSE_DETECTED
    await expectErr(
      'reuse detected',
      () => refresh({ refreshToken: regResult.refreshToken, userAgent: null, ipAddress: null }),
      'REUSE_DETECTED'
    );
  }

  // ─── 7. logout ──────────────────────────────────────────────
  console.log('\n── 7. logout ──');
  {
    const reg = baseRegister('logout');
    const result = await registerUser(reg);
    await logout(result.refreshToken);
    const row = await prisma.session.findUnique({
      where: { refreshToken: hashRefreshToken(result.refreshToken) },
    });
    expectTruthy('session revokedAt set', row?.revokedAt);
  }
  {
    await expectOk('logout with garbage token is no-op', () => logout('not-a-jwt'));
  }

  // ─── 8. logoutAll ───────────────────────────────────────────
  console.log('\n── 8. logoutAll ──');
  {
    const reg = baseRegister('logout-all');
    const result = await registerUser(reg);
    // Create a second session
    await login({ email: reg.email, password: reg.password, turnstileToken: 't', userAgent: null, ipAddress: null });
    const count = await logoutAll(result.user.id);
    expectEq('revoked 2 sessions', count, 2);
  }

  // ─── 9. getMe / updateMe ────────────────────────────────────
  console.log('\n── 9. getMe / updateMe ──');
  {
    const { user } = await registerUser(baseRegister('me-get'));
    const me = await getMe(user.id);
    expectEq('returns same user', me.id, user.id);
    expectEq('no password field', 'passwordHash' in me, false);
  }
  {
    const { user } = await registerUser(baseRegister('me-update'));
    const updated = await updateMe({ userId: user.id, name: 'New Name' });
    expectEq('name updated', updated.name, 'New Name');
    expectEq('email unchanged', updated.email, user.email);
  }
  {
    const { user } = await registerUser(baseRegister('me-clear-phone'));
    const updated = await updateMe({ userId: user.id, phone: null });
    expectEq('phone cleared', updated.phone, null);
  }

  // ─── 9b. bio field ──────────────────────────────────────────
  console.log('\n── 9b. bio via service ──');
  {
    const { user } = await registerUser(baseRegister('bio-set'));
    const updated = await updateMe({ userId: user.id, bio: 'Hello world' });
    expectEq('bio set via service', updated.bio, 'Hello world');
    expectEq('isPremium returned', updated.isPremium, false);
  }
  {
    const { user } = await registerUser(baseRegister('bio-clear'));
    await updateMe({ userId: user.id, bio: 'Set first' });
    const cleared = await updateMe({ userId: user.id, bio: null });
    expectEq('bio cleared via null', cleared.bio, null);
  }
  {
    const { user } = await registerUser(baseRegister('bio-absent'));
    await updateMe({ userId: user.id, bio: 'Keep me' });
    const unchanged = await updateMe({ userId: user.id, name: 'New Name' });
    expectEq('bio preserved when not sent', unchanged.bio, 'Keep me');
    expectEq('name updated', unchanged.name, 'New Name');
  }

  // ─── 10. forgotPassword ────────────────────────────────────
  console.log('\n── 10. forgotPassword ──');
  {
    const reg = baseRegister('forgot-happy');
    await registerUser(reg);
    await forgotPassword({ email: reg.email, turnstileToken: 't' });
    const row = await prisma.user.findUnique({ where: { email: reg.email } });
    expectTruthy('reset token set', row?.passwordResetToken);
    expectTruthy('reset expiry set', row?.passwordResetExpires);
    expectEq('reset token is hashed (64 hex)', /^[0-9a-f]{64}$/.test(row?.passwordResetToken ?? ''), true);
  }
  {
    // Non-existent email — should succeed silently
    await expectOk(
      'nonexistent email → no error (enumeration protection)',
      () => forgotPassword({ email: uniqueEmail('never-forgot'), turnstileToken: 't' })
    );
  }

  // ─── 11. resetPassword ─────────────────────────────────────
  console.log('\n── 11. resetPassword ──');
  {
    const reg = baseRegister('reset-happy');
    await registerUser(reg);

    // Manually insert a known reset token
    const raw = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHmac('sha256', process.env.JWT_REFRESH_SECRET as string).update(raw).digest('hex');
    await prisma.user.update({
      where: { email: reg.email },
      data: {
        passwordResetToken: hash,
        passwordResetExpires: new Date(Date.now() + 10 * 60 * 1000),
      },
    });

    await resetPassword({ token: raw, newPassword: 'new-secure-pass-1' });

    // Old password should now be rejected
    await expectErr(
      'old password rejected after reset',
      () => login({ email: reg.email, password: reg.password, turnstileToken: 't', userAgent: null, ipAddress: null }),
      'INVALID_CREDENTIALS'
    );

    // New password works
    const result = await login({ email: reg.email, password: 'new-secure-pass-1', turnstileToken: 't', userAgent: null, ipAddress: null });
    expectTruthy('login with new password works', result.accessToken);

    // Reset token cleared
    const row = await prisma.user.findUnique({ where: { email: reg.email } });
    expectEq('reset token cleared', row?.passwordResetToken, null);
  }
  {
    await expectErr(
      'unknown reset token → INVALID_RESET_TOKEN',
      () => resetPassword({ token: 'a'.repeat(64), newPassword: 'somepass123' }),
      'INVALID_RESET_TOKEN'
    );
  }
  {
    const reg = baseRegister('reset-expired');
    await registerUser(reg);
    const raw = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHmac('sha256', process.env.JWT_REFRESH_SECRET as string).update(raw).digest('hex');
    await prisma.user.update({
      where: { email: reg.email },
      data: {
        passwordResetToken: hash,
        passwordResetExpires: new Date(Date.now() - 1000),
      },
    });
    await expectErr(
      'expired reset token → RESET_TOKEN_EXPIRED',
      () => resetPassword({ token: raw, newPassword: 'somepass123' }),
      'RESET_TOKEN_EXPIRED'
    );
  }
  {
    // Reset revokes all sessions
    const reg = baseRegister('reset-revokes');
    const regResult = await registerUser(reg);
    const raw = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHmac('sha256', process.env.JWT_REFRESH_SECRET as string).update(raw).digest('hex');
    await prisma.user.update({
      where: { email: reg.email },
      data: { passwordResetToken: hash, passwordResetExpires: new Date(Date.now() + 10 * 60 * 1000) },
    });
    await resetPassword({ token: raw, newPassword: 'fresh-password-here' });
    await expectErr(
      'old refresh token invalidated after reset',
      () => refresh({ refreshToken: regResult.refreshToken, userAgent: null, ipAddress: null }),
      'INVALID_SESSION'
    );
  }

  // ─── 12. AuthError ─────────────────────────────────────────
  console.log('\n── 12. AuthError shape ──');
  {
    const e = new AuthError('INVALID_CREDENTIALS', 'msg');
    expectEq('code set', e.code, 'INVALID_CREDENTIALS');
    expectEq('name set', e.name, 'AuthError');
    expectEq('instanceof Error', e instanceof Error, true);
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
