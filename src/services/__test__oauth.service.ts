import 'dotenv/config';
process.env.EMAIL_PROVIDERS = 'null';

import { prisma } from '../lib/prisma.js';
import {
  handleOAuthSignIn,
  type VerifiedProfile,
} from './oauth.service.js';
import { AuthError } from './auth.service.js';
import { verifyAccessToken } from '../utils/jwt.js';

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
  try { await fn(); fail(label, 'expected throw, got none'); }
  catch (err) {
    if (!(err instanceof AuthError)) { fail(label, `wrong class: ${(err as Error).name}`); return; }
    if (code && err.code !== code) { fail(label, `expected ${code}, got ${err.code}`); return; }
    pass(label);
  }
};

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const expectTruthy = (label: string, value: unknown): void => {
  if (value) pass(label); else fail(label, `expected truthy, got ${JSON.stringify(value)}`);
};

// ─── Fixtures ────────────────────────────────────────────────

const PREFIX = '__test_oauth_';

const cleanup = async (): Promise<void> => {
  await prisma.user.deleteMany({
    where: {
      OR: [
        { email: { startsWith: PREFIX } },
        { googleId: { startsWith: PREFIX } },
        { appleId: { startsWith: PREFIX } },
      ],
    },
  });
};

const uniqueId = (label: string): string =>
  `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}`;

const googleProfile = (label: string, overrides: Partial<VerifiedProfile> = {}): VerifiedProfile => ({
  providerId: uniqueId(`g_${label}`),
  email: `${PREFIX}g_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`,
  emailVerified: true,
  name: `Google ${label}`,
  picture: 'https://example.com/pic.jpg',
  ...overrides,
});

const appleProfile = (label: string, overrides: Partial<VerifiedProfile> = {}): VerifiedProfile => ({
  providerId: uniqueId(`a_${label}`),
  email: `${PREFIX}a_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@privaterelay.appleid.com`,
  emailVerified: true,
  name: null,
  picture: null,
  ...overrides,
});

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' oauth.service adversarial suite');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();

  // ─── 1. New user via Google ─────────────────────────────────
  console.log('── 1. New user via Google ──');
  {
    const p = googleProfile('new');
    const r = await handleOAuthSignIn({
      provider: 'google',
      profile: p,
      userAgent: 'TestUA',
      ipAddress: '1.2.3.4',
    });
    expectEq('created=true', r.created, true);
    expectEq('linked=false', r.linked, false);
    expectEq('email lowercased', r.user.email, p.email);
    expectEq('provider=google', r.user.provider, 'google');
    expectEq('emailVerified true (IdP said so)', r.user.emailVerified, true);
    expectEq('name from Google', r.user.name, p.name);
    expectTruthy('accessToken issued', r.accessToken);
    expectTruthy('refreshToken issued', r.refreshToken);

    const payload = verifyAccessToken(r.accessToken);
    expectEq('access token sub = user id', payload.sub, r.user.id);
    expectEq('access token emailVerified true', payload.emailVerified, true);

    const row = await prisma.user.findUnique({ where: { id: r.user.id } });
    expectEq('googleId stored', row?.googleId, p.providerId);
    expectTruthy('session created', await prisma.session.findFirst({
      where: { userId: r.user.id, revokedAt: null },
    }));
  }

  // ─── 2. Returning Google user ───────────────────────────────
  console.log('\n── 2. Returning Google user ──');
  {
    const p = googleProfile('return');
    await handleOAuthSignIn({ provider: 'google', profile: p, userAgent: null, ipAddress: null });
    const r2 = await handleOAuthSignIn({
      provider: 'google',
      profile: { ...p, name: 'Updated Name' },
      userAgent: null, ipAddress: null,
    });
    expectEq('second sign-in: created=false', r2.created, false);
    expectEq('second sign-in: linked=false', r2.linked, false);
    expectEq('name updated from IdP', r2.user.name, 'Updated Name');
  }

  // ─── 3. New user via Apple ──────────────────────────────────
  console.log('\n── 3. New user via Apple ──');
  {
    const p = appleProfile('new');
    const r = await handleOAuthSignIn({
      provider: 'apple',
      profile: p,
      appleFullName: { givenName: 'Yamin', familyName: 'A' },
      userAgent: null, ipAddress: null,
    });
    expectEq('created=true', r.created, true);
    expectEq('appleId stored', r.user.provider, 'apple');
    expectEq('name from fullName', r.user.name, 'Yamin A');
    expectEq('private relay email preserved', r.user.email, p.email);

    const row = await prisma.user.findUnique({ where: { id: r.user.id } });
    expectEq('appleId column populated', row?.appleId, p.providerId);
  }

  // ─── 4. Apple name only on first sign-in ────────────────────
  console.log('\n── 4. Apple — name only on first sign-in ──');
  {
    const p = appleProfile('firstname');
    const first = await handleOAuthSignIn({
      provider: 'apple',
      profile: p,
      appleFullName: { givenName: 'First', familyName: 'Time' },
      userAgent: null, ipAddress: null,
    });
    expectEq('name captured on first sign-in', first.user.name, 'First Time');

    // Second sign-in: no fullName field
    const second = await handleOAuthSignIn({
      provider: 'apple',
      profile: p,
      appleFullName: null,
      userAgent: null, ipAddress: null,
    });
    expectEq('existing name preserved on second sign-in', second.user.name, 'First Time');
  }

  // ─── 5. Account linking — Google links to email/password ────
  console.log('\n── 5. Account linking ──');
  {
    const email = `${PREFIX}link_${Date.now()}@example.com`;
    const existing = await prisma.user.create({
      data: {
        email,
        provider: 'email',
        passwordHash: 'x',
        emailVerified: true,
        name: 'Password User',
      },
    });
    const p = googleProfile('link', { email, emailVerified: true });
    const r = await handleOAuthSignIn({
      provider: 'google', profile: p, userAgent: null, ipAddress: null,
    });
    expectEq('linked=true', r.linked, true);
    expectEq('same user id (no new account)', r.user.id, existing.id);
    expectEq('original name preserved', r.user.name, 'Password User');

    const row = await prisma.user.findUnique({ where: { id: existing.id } });
    expectEq('googleId attached to existing user', row?.googleId, p.providerId);
    expectEq('provider still "email" (original signup)', row?.provider, 'email');
  }

  // ─── 6. Unverified IdP email does NOT link ──────────────────
  console.log('\n── 6. Unverified IdP email refused ──');
  {
    const email = `${PREFIX}unv_${Date.now()}@example.com`;
    await prisma.user.create({
      data: { email, provider: 'email', passwordHash: 'x', emailVerified: true },
    });
    const p = googleProfile('unv', { email, emailVerified: false });
    await expectErr(
      'unverified email refused → OAUTH_EMAIL_NOT_VERIFIED',
      () => handleOAuthSignIn({ provider: 'google', profile: p, userAgent: null, ipAddress: null }),
      'OAUTH_EMAIL_NOT_VERIFIED'
    );

    const after = await prisma.user.findUnique({ where: { email } });
    expectEq('existing user NOT linked', after?.googleId, null);
  }

  // ─── 7. Unverified email on new user still creates ──────────
  console.log('\n── 7. Unverified new-user creation ──');
  {
    const p = googleProfile('newunv', { emailVerified: false });
    const r = await handleOAuthSignIn({
      provider: 'google', profile: p, userAgent: null, ipAddress: null,
    });
    expectEq('created with emailVerified=false', r.user.emailVerified, false);
  }

  // ─── 8. Missing email entirely ──────────────────────────────
  console.log('\n── 8. Missing email ──');
  {
    const p = { ...googleProfile('noemail'), email: null };
    await expectErr(
      'no email → OAUTH_EMAIL_MISSING',
      () => handleOAuthSignIn({ provider: 'google', profile: p, userAgent: null, ipAddress: null }),
      'OAUTH_EMAIL_MISSING'
    );
  }

  // ─── 9. Case-insensitive email match ────────────────────────
  console.log('\n── 9. Case-insensitive email match ──');
  {
    const base = `${PREFIX}case_${Date.now()}`;
    const stored = `${base}@example.com`;
    await prisma.user.create({
      data: { email: stored, provider: 'email', passwordHash: 'x', emailVerified: true },
    });
    const p = googleProfile('case', { email: stored.toUpperCase() });
    const r = await handleOAuthSignIn({
      provider: 'google', profile: p, userAgent: null, ipAddress: null,
    });
    expectEq('uppercase IdP email links to lowercase stored', r.linked, true);
  }

  // ─── 10. Cross-provider link (Google then Apple) ────────────
  console.log('\n── 10. Cross-provider link ──');
  {
    const email = `${PREFIX}xp_${Date.now()}@example.com`;
    const g = await handleOAuthSignIn({
      provider: 'google',
      profile: googleProfile('xp', { email }),
      userAgent: null, ipAddress: null,
    });
    const a = await handleOAuthSignIn({
      provider: 'apple',
      profile: appleProfile('xp', { email, emailVerified: true }),
      userAgent: null, ipAddress: null,
    });
    expectEq('same user across providers', a.user.id, g.user.id);
    const row = await prisma.user.findUnique({ where: { id: g.user.id } });
    expectTruthy('googleId still set', row?.googleId);
    expectTruthy('appleId also set', row?.appleId);
  }

  // ─── 11. Session created for each sign-in ───────────────────
  console.log('\n── 11. Session per sign-in ──');
  {
    const p = googleProfile('sessions');
    await handleOAuthSignIn({ provider: 'google', profile: p, userAgent: null, ipAddress: null });
    await handleOAuthSignIn({ provider: 'google', profile: p, userAgent: null, ipAddress: null });
    const sessions = await prisma.session.findMany({
      where: { user: { googleId: p.providerId }, revokedAt: null },
    });
    expectEq('two active sessions', sessions.length, 2);
  }

  // ─── 12. lastLoginAt stamped ────────────────────────────────
  console.log('\n── 12. lastLoginAt ──');
  {
    const p = googleProfile('lastlogin');
    const r = await handleOAuthSignIn({
      provider: 'google', profile: p, userAgent: null, ipAddress: null,
    });
    const row = await prisma.user.findUnique({ where: { id: r.user.id } });
    expectTruthy('lastLoginAt set', row?.lastLoginAt);
    expectEq('failedLoginAttempts reset', row?.failedLoginAttempts, 0);
    expectEq('lockedUntil cleared', row?.lockedUntil, null);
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
