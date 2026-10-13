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

const PREFIX = '__test_khatam_e2e_';

const cleanup = async (): Promise<void> => {
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
};

const makeUser = async (label: string): Promise<{ id: string; accessToken: string }> => {
  const email = `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const u = await prisma.user.create({
    data: { email, provider: 'email', emailVerified: true, name: `User ${label}` },
  });
  const token = signAccessToken({ sub: u.id, role: 'USER', emailVerified: true });
  return { id: u.id, accessToken: token };
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' khatam E2E suite — HTTP via supertest');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();

  const user = await makeUser('main');

  // ─── 1. Auth required ──────────────────────────────────────
  console.log('── 1. Auth required ──');
  {
    const res = await request(app).get('/api/khatam/active');
    expectEq('GET /active without auth → 401', res.status, 401);
    expectEq('MISSING_TOKEN code', res.body.code, 'MISSING_TOKEN');
  }
  {
    const res = await request(app).post('/api/khatam/start').send({ targetJuz: 30, targetDays: 30 });
    expectEq('POST /start without auth → 401', res.status, 401);
  }

  // ─── 2. Empty state ────────────────────────────────────────
  console.log('\n── 2. GET /api/khatam/active — empty ──');
  {
    const res = await request(app)
      .get('/api/khatam/active')
      .set('Authorization', `Bearer ${user.accessToken}`);
    expectEq('200 with no active', res.status, 200);
    expectEq('data is null', res.body.data, null);
  }

  // ─── 3. Start — happy ──────────────────────────────────────
  console.log('\n── 3. POST /api/khatam/start ──');
  {
    const res = await request(app)
      .post('/api/khatam/start')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ targetDays: 45 });
    expectEq('201 created', res.status, 201);
    expectEq('targetJuz always 30', res.body.data?.targetJuz, 30);
    expectEq('custom targetDays stored', res.body.data?.targetDays, 45);
    expectEq('completedJuz 0', res.body.data?.completedJuz, 0);
    expectEq('currentJuz 1', res.body.data?.currentJuz, 1);
    expectEq('lastPage null', res.body.data?.lastPage, null);
    expectEq('completedAt null', res.body.data?.completedAt, null);
  }

  // ─── 4. Start — validation ─────────────────────────────────
  console.log('\n── 4. Start — validation ──');
  {
    const res = await request(app)
      .post('/api/khatam/start')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ targetDays: 0 });
    expectEq('targetDays 0 → 400', res.status, 400);
    expectEq('VALIDATION_ERROR', res.body.code, 'VALIDATION_ERROR');
  }
  {
    const res = await request(app)
      .post('/api/khatam/start')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({});
    expectEq('missing targetDays → 400', res.status, 400);
  }
  {
    const res = await request(app)
      .post('/api/khatam/start')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ targetDays: 30 });
    expectEq('second start while active → 409', res.status, 409);
    expectEq('KHATAM_ALREADY_ACTIVE code', res.body.code, 'KHATAM_ALREADY_ACTIVE');
  }

  // ─── 5. Progress ───────────────────────────────────────────
  console.log('\n── 5. PATCH /api/khatam/progress ──');
  {
    const res = await request(app)
      .patch('/api/khatam/progress')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ completedJuz: 3, currentJuz: 4, lastPage: 50 });
    expectEq('200 updated', res.status, 200);
    expectEq('completedJuz 3', res.body.data?.completedJuz, 3);
    expectEq('currentJuz 4', res.body.data?.currentJuz, 4);
    expectEq('lastPage 50', res.body.data?.lastPage, 50);
  }
  {
    // Since targetJuz is always 30, the validator bounds completedJuz
    // at 30. Anything above is caught before reaching the service.
    const res = await request(app)
      .patch('/api/khatam/progress')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ completedJuz: 31 });
    expectEq('completedJuz 31 → 400', res.status, 400);
    expectEq('VALIDATION_ERROR (validator)', res.body.code, 'VALIDATION_ERROR');
  }
  {
    // Well above any bound — still validator.
    const res = await request(app)
      .patch('/api/khatam/progress')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ completedJuz: 91 });
    expectEq('completedJuz 91 → 400', res.status, 400);
    expectEq('VALIDATION_ERROR (validator)', res.body.code, 'VALIDATION_ERROR');
  }
  {
    const res = await request(app)
      .patch('/api/khatam/progress')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ lastPage: 9999 });
    expectEq('lastPage out of range → 400', res.status, 400);
  }
  {
    const res = await request(app)
      .patch('/api/khatam/progress')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({});
    expectEq('no fields → 400', res.status, 400);
    expectEq('VALIDATION_ERROR', res.body.code, 'VALIDATION_ERROR');
  }

  // ─── 6. Progress with no active ────────────────────────────
  console.log('\n── 6. Progress — no active ──');
  {
    const emptyUser = await makeUser('empty-progress');
    const res = await request(app)
      .patch('/api/khatam/progress')
      .set('Authorization', `Bearer ${emptyUser.accessToken}`)
      .send({ completedJuz: 1 });
    expectEq('no active → 404', res.status, 404);
    expectEq('KHATAM_NOT_FOUND code', res.body.code, 'KHATAM_NOT_FOUND');
  }

  // ─── 7. Complete ───────────────────────────────────────────
  console.log('\n── 7. POST /api/khatam/complete ──');
  {
    const res = await request(app)
      .post('/api/khatam/complete')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({});
    expectEq('200 completed', res.status, 200);
    expectTruthy('completedAt set', res.body.data?.completedAt);
  }
  {
    const res = await request(app)
      .get('/api/khatam/active')
      .set('Authorization', `Bearer ${user.accessToken}`);
    expectEq('active null after complete', res.body.data, null);
  }
  {
    const res = await request(app)
      .post('/api/khatam/complete')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({});
    expectEq('second complete idempotent → 200', res.status, 200);
  }

  // ─── 8. New cycle after complete ───────────────────────────
  console.log('\n── 8. New cycle ──');
  {
    const res = await request(app)
      .post('/api/khatam/start')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ targetDays: 180 });
    expectEq('can start new after complete → 201', res.status, 201);
    expectEq('targetJuz still 30', res.body.data?.targetJuz, 30);
    expectEq('custom targetDays 180', res.body.data?.targetDays, 180);
    expectEq('fresh completedJuz 0', res.body.data?.completedJuz, 0);
  }

  // ─── 9. User isolation ─────────────────────────────────────
  console.log('\n── 9. User isolation ──');
  {
    const uA = await makeUser('iso-a');
    const uB = await makeUser('iso-b');
    await request(app)
      .post('/api/khatam/start')
      .set('Authorization', `Bearer ${uA.accessToken}`)
      .send({ targetDays: 30 });
    const bActive = await request(app)
      .get('/api/khatam/active')
      .set('Authorization', `Bearer ${uB.accessToken}`);
    expectEq('user B sees no khatam', bActive.body.data, null);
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
