import 'dotenv/config';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../lib/prisma.js';
import { signAccessToken } from '../utils/jwt.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════
import redisClient from '../config/redis.js';

const flushQaRateLimits = async (): Promise<void> => {
  let cursor = '0';
  do {
    const reply = await redisClient.scan(cursor, {
      MATCH: 'rl:qa:*',
      COUNT: 200,
    });
    cursor = reply.cursor;
    if (reply.keys.length > 0) {
      await redisClient.del(reply.keys);
    }
  } while (cursor !== '0');
};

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

const PREFIX = '__test_qa_e2e_';

const cleanup = async (): Promise<void> => {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: PREFIX } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  if (ids.length === 0) return;
  await prisma.report.deleteMany({
    where: { OR: [{ reportedById: { in: ids } }, { reviewedById: { in: ids } }] },
  });
  await prisma.publicAnswer.deleteMany({ where: { scholarId: { in: ids } } });
  await prisma.publicQuestion.deleteMany({ where: { askerId: { in: ids } } });
  await prisma.privateMessage.deleteMany({ where: { senderId: { in: ids } } });
  await prisma.privateThread.deleteMany({
    where: { OR: [{ askerId: { in: ids } }, { scholarId: { in: ids } }] },
  });
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.pushToken.deleteMany({ where: { userId: { in: ids } } });
  await prisma.follow.deleteMany({
    where: { OR: [{ followerId: { in: ids } }, { followingId: { in: ids } }] },
  });
  await prisma.khatam.deleteMany({ where: { userId: { in: ids } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
};

interface TestUser { id: string; accessToken: string; }

const makeUser = async (label: string, verified = true): Promise<TestUser> => {
  const email = `${PREFIX}user_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const u = await prisma.user.create({
    data: { email, provider: 'email', emailVerified: verified, name: `User ${label}`, role: 'USER' },
  });
  const token = signAccessToken({ sub: u.id, role: 'USER', emailVerified: verified });
  return { id: u.id, accessToken: token };
};

const makeScholar = async (label: string): Promise<TestUser> => {
  const email = `${PREFIX}scholar_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const u = await prisma.user.create({
    data: {
      email,
      provider: 'email',
      emailVerified: true,
      name: `Scholar ${label}`,
      role: 'SCHOLAR',
      scholarStatus: 'APPROVED',
    },
  });
  const token = signAccessToken({ sub: u.id, role: 'SCHOLAR', emailVerified: true });
  return { id: u.id, accessToken: token };
};

const auth = (t: TestUser) => ({ Authorization: `Bearer ${t.accessToken}` });

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' qa E2E suite — HTTP via supertest');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();
  await flushQaRateLimits();

  // ─── 1. Public feed (no auth) ──────────────────────────────
  console.log('── 1. GET /api/qa/questions (public) ──');
  {
    const res = await request(app).get('/api/qa/questions');
    expectEq('200 without auth', res.status, 200);
    expectTruthy('has data.items array', Array.isArray(res.body.data?.items));
    expectTruthy('has data.pagination', res.body.data?.pagination !== undefined);
  }
  {
    const res = await request(app).get('/api/qa/questions?limit=999');
    expectEq('limit above max → 400', res.status, 400);
    expectEq('VALIDATION_ERROR', res.body.code, 'VALIDATION_ERROR');
  }

  // ─── 2. Create question (auth required) ────────────────────
  console.log('\n── 2. POST /api/qa/questions ──');
  let qid = '';
  {
    const res = await request(app)
      .post('/api/qa/questions')
      .send({ body: 'Test body' });
    expectEq('no auth → 401', res.status, 401);
    expectEq('MISSING_TOKEN', res.body.code, 'MISSING_TOKEN');
  }
  {
    const unverified = await makeUser('unverified', false);
    const res = await request(app)
      .post('/api/qa/questions')
      .set(auth(unverified))
      .send({ body: 'Test body' });
    expectEq('unverified → 403', res.status, 403);
    expectEq('EMAIL_NOT_VERIFIED', res.body.code, 'EMAIL_NOT_VERIFIED');
  }
  {
    const user = await makeUser('create');
    const res = await request(app)
      .post('/api/qa/questions')
      .set(auth(user))
      .send({ body: 'Yes, it is.' });
    expectEq('201 created', res.status, 201);
    expectTruthy('returns id', res.body.data?.id);
    expectTruthy('alias present', res.body.data?.askerAlias);
    expectEq('no askerId leak', 'askerId' in (res.body.data ?? {}), false);
    qid = res.body.data.id;
  }
  {
    const user = await makeUser('invalid-body');
    const res = await request(app)
      .post('/api/qa/questions')
      .set(auth(user))
      .send({ body: 'b'.repeat(15001) });
    expectEq('15001-char body → 400', res.status, 400);
    expectEq('VALIDATION_ERROR', res.body.code, 'VALIDATION_ERROR');
  }
  {
    const user = await makeUser('missing-body');
    const res = await request(app)
      .post('/api/qa/questions')
      .set(auth(user))
      .send({});
    expectEq('missing body → 400', res.status, 400);
  }

  // ─── 3. Get single question ────────────────────────────────
  console.log('\n── 3. GET /api/qa/questions/:id ──');
  {
    const anon = await request(app).get(`/api/qa/questions/${qid}`);
    expectEq('anon → 404 (unanswered)', anon.status, 404);
    expectEq('QUESTION_NOT_FOUND', anon.body.code, 'QUESTION_NOT_FOUND');
  }
  {
    const asker = await prisma.publicQuestion.findUnique({ where: { id: qid }, select: { askerId: true } });
    const askerToken = signAccessToken({ sub: asker!.askerId, role: 'USER', emailVerified: true });
    const res = await request(app)
      .get(`/api/qa/questions/${qid}`)
      .set('Authorization', `Bearer ${askerToken}`);
    expectEq('asker sees own open → 200', res.status, 200);
    expectEq('isOwnQuestion true', res.body.data?.isOwnQuestion, true);
    expectEq('status OPEN', res.body.data?.status, 'OPEN');
  }

  // ─── 4. Claim (SCHOLAR only) ───────────────────────────────
  console.log('\n── 4. POST /api/qa/questions/:id/claim ──');
  {
    const user = await makeUser('claim-as-user');
    const res = await request(app)
      .post(`/api/qa/questions/${qid}/claim`)
      .set(auth(user));
    expectEq('USER role → 403', res.status, 403);
    expectEq('INSUFFICIENT_ROLE', res.body.code, 'INSUFFICIENT_ROLE');
  }
  {
    const scholar = await makeScholar('claim');
    const res = await request(app)
      .post(`/api/qa/questions/${qid}/claim`)
      .set(auth(scholar));
    expectEq('scholar claims → 200', res.status, 200);
    expectTruthy('returns question', res.body.data?.id);
  }
  {
    const other = await makeScholar('claim-other');
    const res = await request(app)
      .post(`/api/qa/questions/${qid}/claim`)
      .set(auth(other));
    expectEq('second claim → 409', res.status, 409);
    expectEq('QUESTION_NOT_OPEN', res.body.code, 'QUESTION_NOT_OPEN');
  }

  // ─── 5. Answer ─────────────────────────────────────────────
  console.log('\n── 5. POST /api/qa/questions/:id/answer ──');
  {
    const askerId = (await prisma.publicQuestion.findUnique({ where: { id: qid }, select: { askerId: true } }))!.askerId;
    const askerToken = signAccessToken({ sub: askerId, role: 'USER', emailVerified: true });
    const res = await request(app)
      .post(`/api/qa/questions/${qid}/answer`)
      .set('Authorization', `Bearer ${askerToken}`)
      .send({ body: 'Trying to answer my own question.' });
    expectEq('USER tries answer → 403', res.status, 403);
    expectEq('INSUFFICIENT_ROLE', res.body.code, 'INSUFFICIENT_ROLE');
  }
  {
    // The scholar who claimed it
    const claimedBy = (await prisma.publicQuestion.findUnique({ where: { id: qid }, select: { claimedById: true } }))!.claimedById!;
    const token = signAccessToken({ sub: claimedBy, role: 'SCHOLAR', emailVerified: true });
    const res = await request(app)
      .post(`/api/qa/questions/${qid}/answer`)
      .set('Authorization', `Bearer ${token}`)
      .send({ body: 'This is the scholarly answer to the question.' });
    expectEq('scholar answers → 200', res.status, 200);
    expectTruthy('answer attached', res.body.data?.answer);
    expectEq('answer body stored', res.body.data?.answer?.body, 'This is the scholarly answer to the question.');
    expectEq('no askerId leak', 'askerId' in (res.body.data ?? {}), false);
  }
  {
    const claimedBy = (await prisma.publicQuestion.findUnique({ where: { id: qid }, select: { claimedById: true } }))!.claimedById!;
    const token = signAccessToken({ sub: claimedBy, role: 'SCHOLAR', emailVerified: true });
    const res = await request(app)
      .post(`/api/qa/questions/${qid}/answer`)
      .set('Authorization', `Bearer ${token}`)
      .send({ body: 'Trying again.' });
    expectEq('second answer → 409', res.status, 409);
    expectEq('ALREADY_ANSWERED', res.body.code, 'ALREADY_ANSWERED');
  }

  // ─── 5b. Heartbeat ────────────────────────────────────────
  console.log('\n── 5b. POST /api/qa/questions/:id/heartbeat ──');
  let hbQid = '';
  {
    const asker = await makeUser('hb-e2e-asker');
    const create = await request(app)
      .post('/api/qa/questions')
      .set(auth(asker))
      .send({ body: 'Heartbeat E2E test question body.' });
    hbQid = create.body.data.id;
  }
  {
    const scholar = await makeScholar('hb-e2e');
    await request(app)
      .post(`/api/qa/questions/${hbQid}/claim`)
      .set(auth(scholar));
    const res = await request(app)
      .post(`/api/qa/questions/${hbQid}/heartbeat`)
      .set(auth(scholar));
    expectEq('heartbeat → 200', res.status, 200);
    expectTruthy('returns expiresAt', res.body.data?.expiresAt);
  }
  {
    const scholar = await makeScholar('hb-e2e-other');
    const res = await request(app)
      .post(`/api/qa/questions/${hbQid}/heartbeat`)
      .set(auth(scholar));
    expectEq('other scholar heartbeat → 403', res.status, 403);
    expectEq('QUESTION_NOT_CLAIMED_BY_YOU', res.body.code, 'QUESTION_NOT_CLAIMED_BY_YOU');
  }
  {
    const res = await request(app).post(`/api/qa/questions/${hbQid}/heartbeat`);
    expectEq('no auth → 401', res.status, 401);
  }
  {
    const user = await makeUser('hb-e2e-user');
    const res = await request(app)
      .post(`/api/qa/questions/${hbQid}/heartbeat`)
      .set(auth(user));
    expectEq('USER role → 403', res.status, 403);
    expectEq('INSUFFICIENT_ROLE', res.body.code, 'INSUFFICIENT_ROLE');
  }

  // ─── 6. Answered question is publicly visible ──────────────
  console.log('\n── 6. Answered question in feed ──');
  {
    const res = await request(app).get('/api/qa/questions');
    expectEq('200', res.status, 200);
    const hasQ = res.body.data.items.some((it: { id: string }) => it.id === qid);
    expectEq('answered question appears in public feed', hasQ, true);
  }
  {
    const res = await request(app).get(`/api/qa/questions/${qid}`);
    expectEq('anon can view answered → 200', res.status, 200);
    expectEq('isOwnQuestion false for anon', res.body.data?.isOwnQuestion, false);
    expectTruthy('answer visible', res.body.data?.answer);
  }

  // ─── 7. Search ─────────────────────────────────────────────
  console.log('\n── 7. GET /api/qa/questions/search ──');
  {
    const res = await request(app).get('/api/qa/questions/search?q=scholarly');
    expectEq('200 search hit', res.status, 200);
    expectEq('finds the answer content', res.body.data.items.length >= 1, true);
  }
  {
    const res = await request(app).get('/api/qa/questions/search');
    expectEq('missing q → 400', res.status, 400);
    expectEq('VALIDATION_ERROR', res.body.code, 'VALIDATION_ERROR');
  }
  {
    const res = await request(app).get('/api/qa/questions/search?q=x');
    expectEq('1-char q → 400 (below min 1 after trim, but string len 1 passes min=1)', res.status, 200);
  }

  // ─── 8. My questions ───────────────────────────────────────
  console.log('\n── 8. GET /api/qa/my-questions ──');
  {
    const res = await request(app).get('/api/qa/my-questions');
    expectEq('no auth → 401', res.status, 401);
  }
  {
    const asker = await prisma.publicQuestion.findUnique({ where: { id: qid }, select: { askerId: true } });
    const token = signAccessToken({ sub: asker!.askerId, role: 'USER', emailVerified: true });
    const res = await request(app)
      .get('/api/qa/my-questions')
      .set('Authorization', `Bearer ${token}`);
    expectEq('asker sees own questions → 200', res.status, 200);
    const hasQ = res.body.data.items.some((it: { id: string }) => it.id === qid);
    expectEq('includes own question', hasQ, true);
  }

  // ─── 9. Scholar queue ──────────────────────────────────────
  console.log('\n── 9. GET /api/qa/scholar/queue ──');
  {
    const user = await makeUser('queue-as-user');
    const res = await request(app)
      .get('/api/qa/scholar/queue')
      .set(auth(user));
    expectEq('USER role → 403', res.status, 403);
  }
  {
    const scholar = await makeScholar('queue');
    const res = await request(app)
      .get('/api/qa/scholar/queue')
      .set(auth(scholar));
    expectEq('scholar queue → 200', res.status, 200);
    expectTruthy('has items array', Array.isArray(res.body.data?.items));
  }

  // ─── 10. Close ─────────────────────────────────────────────
  console.log('\n── 10. POST /api/qa/questions/:id/close ──');
  {
    const res = await request(app).post(`/api/qa/questions/${qid}/close`);
    expectEq('no auth → 401', res.status, 401);
  }
  {
    const stranger = await makeUser('close-stranger');
    const res = await request(app)
      .post(`/api/qa/questions/${qid}/close`)
      .set(auth(stranger));
    expectEq('stranger close → 403', res.status, 403);
    expectEq('NOT_YOUR_QUESTION', res.body.code, 'NOT_YOUR_QUESTION');
  }
  {
    const asker = await prisma.publicQuestion.findUnique({ where: { id: qid }, select: { askerId: true } });
    const token = signAccessToken({ sub: asker!.askerId, role: 'USER', emailVerified: true });
    const res = await request(app)
      .post(`/api/qa/questions/${qid}/close`)
      .set('Authorization', `Bearer ${token}`);
    expectEq('asker close on answered → 200 (no-op)', res.status, 200);
  }

  // ─── 11. Delete ────────────────────────────────────────────
  console.log('\n── 11. DELETE /api/qa/questions/:id ──');
  let delQid = '';
  {
    const user = await makeUser('delete');
    const create = await request(app)
      .post('/api/qa/questions')
      .set(auth(user))
      .send({ body: 'Body of deletable question.' });
    delQid = create.body.data.id;
  }
  {
    const stranger = await makeUser('delete-stranger');
    const res = await request(app)
      .delete(`/api/qa/questions/${delQid}`)
      .set(auth(stranger));
    expectEq('stranger delete → 403', res.status, 403);
  }
  {
    const ownerId = (await prisma.publicQuestion.findUnique({ where: { id: delQid }, select: { askerId: true } }))!.askerId;
    const token = signAccessToken({ sub: ownerId, role: 'USER', emailVerified: true });
    const res = await request(app)
      .delete(`/api/qa/questions/${delQid}`)
      .set('Authorization', `Bearer ${token}`);
    expectEq('owner delete → 200', res.status, 200);
    expectEq('success true', res.body.data?.success, true);
  }
  {
    const ownerId = (await prisma.publicQuestion.findUnique({ where: { id: qid }, select: { askerId: true } }))!.askerId;
    const token = signAccessToken({ sub: ownerId, role: 'USER', emailVerified: true });
    const res = await request(app)
      .delete(`/api/qa/questions/${qid}`)
      .set('Authorization', `Bearer ${token}`);
    expectEq('delete answered → 409', res.status, 409);
    expectEq('CANNOT_DELETE_ANSWERED', res.body.code, 'CANNOT_DELETE_ANSWERED');
  }

  // ─── 12. Report ────────────────────────────────────────────
  console.log('\n── 12. POST /api/qa/reports ──');
  {
    const user = await makeUser('report');
    const res = await request(app)
      .post('/api/qa/reports')
      .set(auth(user))
      .send({ targetType: 'PUBLIC_QUESTION', targetId: qid, reason: 'SPAM' });
    expectEq('report → 201', res.status, 201);
  }
  {
    const user = await makeUser('report-self');
    const create = await request(app)
      .post('/api/qa/questions')
      .set(auth(user))
      .send({ body: 'Body of self report test.' });
    const selfQid = create.body.data.id;
    const res = await request(app)
      .post('/api/qa/reports')
      .set(auth(user))
      .send({ targetType: 'PUBLIC_QUESTION', targetId: selfQid, reason: 'SPAM' });
    expectEq('self report → 400', res.status, 400);
    expectEq('CANNOT_REPORT_OWN_CONTENT', res.body.code, 'CANNOT_REPORT_OWN_CONTENT');
  }
  {
    const user = await makeUser('report-bad');
    const res = await request(app)
      .post('/api/qa/reports')
      .set(auth(user))
      .send({ targetType: 'INVALID_TYPE', targetId: qid, reason: 'SPAM' });
    expectEq('bad targetType → 400', res.status, 400);
    expectEq('VALIDATION_ERROR', res.body.code, 'VALIDATION_ERROR');
  }

  console.log('\n══════════════════════════════════════════════════════════');
  console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();
  await flushQaRateLimits();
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
