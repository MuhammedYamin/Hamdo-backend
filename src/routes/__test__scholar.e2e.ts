import 'dotenv/config';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../lib/prisma.js';
import { signAccessToken } from '../utils/jwt.js';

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
const expectTruthy = (label: string, v: unknown): void => {
  if (v) pass(label); else fail(label, `expected truthy, got ${JSON.stringify(v)}`);
};

const PREFIX = '__test_scholar_e2e_';

const cleanup = async (): Promise<void> => {
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
};

const makeScholar = async (label: string, overrides: Record<string, unknown> = {}): Promise<{ id: string; accessToken: string }> => {
  const email = `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const u = await prisma.user.create({
    data: {
      email,
      provider: 'email',
      emailVerified: true,
      name: `Test ${label}`,
      role: 'SCHOLAR',
      scholarStatus: 'APPROVED',
      bio: `Bio ${label}`,
      ...overrides,
    },
  });
  const token = signAccessToken({ sub: u.id, role: 'SCHOLAR', emailVerified: u.emailVerified });
  return { id: u.id, accessToken: token };
};

const makeUser = async (label: string, verified = true): Promise<{ id: string; accessToken: string }> => {
  const email = `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const u = await prisma.user.create({
    data: {
      email,
      provider: 'email',
      emailVerified: verified,
      name: `User ${label}`,
      role: 'USER',
    },
  });
  const token = signAccessToken({ sub: u.id, role: 'USER', emailVerified: verified });
  return { id: u.id, accessToken: token };
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' scholar E2E suite — HTTP via supertest');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();

  const scholar = await makeScholar('main');
  const scholar2 = await makeScholar('second');
  const normalUser = await makeUser('normal');

  // ─── 1. Public list ────────────────────────────────────────
  console.log('── 1. GET /api/scholars ──');
  {
    const res = await request(app).get('/api/scholars');
    expectEq('200 without auth', res.status, 200);
    expectTruthy('has data.items array', Array.isArray(res.body.data?.items));
    expectTruthy('has data.pagination', res.body.data?.pagination !== undefined);
  }
  {
    const res = await request(app).get(`/api/scholars?q=Test%20main`);
    expectEq('search returns 200', res.status, 200);
    expectTruthy('search filters', res.body.data.items.length >= 1);
  }
  {
    const res = await request(app).get('/api/scholars?limit=999');
    expectEq('limit above max → 400', res.status, 400);
    expectEq('VALIDATION_ERROR code', res.body.code, 'VALIDATION_ERROR');
  }
  {
    const res = await request(app).get('/api/scholars?page=-1');
    expectEq('negative page → 400', res.status, 400);
  }

  // ─── 2. Public single ──────────────────────────────────────
  console.log('\n── 2. GET /api/scholars/:id ──');
  {
    const res = await request(app).get(`/api/scholars/${scholar.id}`);
    expectEq('200 without auth', res.status, 200);
    expectEq('isVerifiedScholar true', res.body.data?.isVerifiedScholar, true);
    expectEq('no email in body', 'email' in (res.body.data ?? {}), false);
    expectEq('no phone in body', 'phone' in (res.body.data ?? {}), false);
    expectEq('no gender in body', 'gender' in (res.body.data ?? {}), false);
    expectEq('no dob in body', 'dob' in (res.body.data ?? {}), false);
    expectEq('no role in body', 'role' in (res.body.data ?? {}), false);
    expectEq('isFollowing false (anon)', res.body.data?.isFollowing, false);
  }
  {
    const res = await request(app).get(`/api/scholars/${normalUser.id}`);
    expectEq('normal user id → 404', res.status, 404);
    expectEq('SCHOLAR_NOT_FOUND code', res.body.code, 'SCHOLAR_NOT_FOUND');
  }
  {
    const res = await request(app).get('/api/scholars/doesnotexist999');
    expectEq('missing id → 404', res.status, 404);
  }
  {
    const res = await request(app)
      .get(`/api/scholars/${scholar.id}`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    expectEq('authed request → 200', res.status, 200);
    expectEq('isFollowing false for non-follower', res.body.data?.isFollowing, false);
  }

  // ─── 3. Follow — auth required ─────────────────────────────
  console.log('\n── 3. POST /:id/follow ──');
  {
    const res = await request(app).post(`/api/scholars/${scholar.id}/follow`);
    expectEq('no auth → 401', res.status, 401);
    expectEq('MISSING_TOKEN', res.body.code, 'MISSING_TOKEN');
  }

  // ─── 4. Follow — verified required ─────────────────────────
  console.log('\n── 4. Follow — verified gate ──');
  {
    const unverified = await makeUser('unverified', false);
    const res = await request(app)
      .post(`/api/scholars/${scholar.id}/follow`)
      .set('Authorization', `Bearer ${unverified.accessToken}`);
    expectEq('unverified → 403', res.status, 403);
    expectEq('EMAIL_NOT_VERIFIED code', res.body.code, 'EMAIL_NOT_VERIFIED');
  }
  {
    const unverified = await makeUser('unverified2', false);
    const res = await request(app)
      .delete(`/api/scholars/${scholar.id}/follow`)
      .set('Authorization', `Bearer ${unverified.accessToken}`);
    expectEq('unverified unfollow → 403', res.status, 403);
    expectEq('EMAIL_NOT_VERIFIED code', res.body.code, 'EMAIL_NOT_VERIFIED');
  }

  // ─── 5. Follow happy path ──────────────────────────────────
  console.log('\n── 5. Follow happy path ──');
  {
    const res = await request(app)
      .post(`/api/scholars/${scholar.id}/follow`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    expectEq('follow → 200', res.status, 200);
    expectEq('isFollowing true', res.body.data?.isFollowing, true);
    expectEq('followerCount 1', res.body.data?.followerCount, 1);
  }
  {
    const res = await request(app)
      .post(`/api/scholars/${scholar.id}/follow`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    expectEq('duplicate follow → 409', res.status, 409);
    expectEq('ALREADY_FOLLOWING code', res.body.code, 'ALREADY_FOLLOWING');
  }
  {
    const res = await request(app)
      .get(`/api/scholars/${scholar.id}`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    expectEq('isFollowing true in profile', res.body.data?.isFollowing, true);
  }

  // ─── 6. Follow self ────────────────────────────────────────
  console.log('\n── 6. Follow self ──');
  {
    const res = await request(app)
      .post(`/api/scholars/${scholar.id}/follow`)
      .set('Authorization', `Bearer ${scholar.accessToken}`);
    expectEq('self-follow → 400', res.status, 400);
    expectEq('CANNOT_FOLLOW_SELF code', res.body.code, 'CANNOT_FOLLOW_SELF');
  }

  // ─── 7. Follow non-scholar ─────────────────────────────────
  console.log('\n── 7. Follow non-scholar ──');
  {
    const otherNormalUser = await makeUser('other-normal');
    const res = await request(app)
      .post(`/api/scholars/${otherNormalUser.id}/follow`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    expectEq('follow normal user → 404', res.status, 404);
    expectEq('SCHOLAR_NOT_FOUND', res.body.code, 'SCHOLAR_NOT_FOUND');
  }

  // ─── 8. Unfollow ───────────────────────────────────────────
  console.log('\n── 8. Unfollow ──');
  {
    const res = await request(app)
      .delete(`/api/scholars/${scholar.id}/follow`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    expectEq('unfollow → 200', res.status, 200);
    expectEq('isFollowing false', res.body.data?.isFollowing, false);
    expectEq('followerCount 0', res.body.data?.followerCount, 0);
  }
  {
    const res = await request(app)
      .delete(`/api/scholars/${scholar.id}/follow`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    expectEq('double unfollow → 409', res.status, 409);
    expectEq('NOT_FOLLOWING code', res.body.code, 'NOT_FOLLOWING');
  }

  // ─── 9. Isolation between two scholars ─────────────────────
  console.log('\n── 9. Per-scholar isolation ──');
  {
    await request(app)
      .post(`/api/scholars/${scholar2.id}/follow`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    const p1 = await request(app)
      .get(`/api/scholars/${scholar.id}`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    const p2 = await request(app)
      .get(`/api/scholars/${scholar2.id}`)
      .set('Authorization', `Bearer ${normalUser.accessToken}`);
    expectEq('scholar1 not followed', p1.body.data.isFollowing, false);
    expectEq('scholar2 followed', p2.body.data.isFollowing, true);
  }

  // ─── 10. Pagination envelope ───────────────────────────────
  console.log('\n── 10. Pagination envelope ──');
  {
    const res = await request(app).get('/api/scholars?page=1&limit=2');
    expectEq('page echoed', res.body.data.pagination.page, 1);
    expectEq('limit echoed', res.body.data.pagination.limit, 2);
    expectTruthy('hasMore boolean present', typeof res.body.data.pagination.hasMore === 'boolean');
    expectTruthy('totalPages present', typeof res.body.data.pagination.totalPages === 'number');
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
