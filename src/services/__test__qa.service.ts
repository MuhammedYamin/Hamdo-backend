import 'dotenv/config';
import { prisma } from '../lib/prisma.js';
import {
  createPublicQuestion,
  claimPublicQuestion,
  heartbeatClaim,
  submitPublicAnswer,
  closePublicQuestion,
  deletePublicQuestion,
  getPublicQuestionById,
  listPublicFeed,
  searchPublicQuestions,
  listMyPublicQuestions,
  listScholarQueue,
  reportContent,
  QaError,
} from './qa/index.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

// Guarantee cleanup even if the suite crashes. The `main().catch`
// block already runs cleanup on uncaught errors, but SIGINT or a
// hard crash bypasses it. This handler catches the remaining paths.
process.on('SIGINT', async () => {
  console.log('\n[cleanup] SIGINT received — cleaning up test users...');
  try { await cleanup(); } catch { /* ignore */ }
  process.exit(130);
});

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
  code?: QaError['code']
): Promise<void> => {
  try {
    await fn();
    fail(label, 'expected throw, got none');
  } catch (err) {
    if (!(err instanceof QaError)) { fail(label, `wrong class: ${(err as Error).name}`); return; }
    if (code && err.code !== code) { fail(label, `expected ${code}, got ${err.code}`); return; }
    pass(label);
  }
};

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const expectTruthy = (label: string, v: unknown): void => {
  if (v) pass(label); else fail(label, `expected truthy, got ${JSON.stringify(v)}`);
};

// ─── Fixtures ────────────────────────────────────────────────
const PREFIX = '__test_qa_';

const cleanup = async (): Promise<void> => {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: PREFIX } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  if (ids.length === 0) return;

  // Delete in dependency order. Explicit deletes (not relying on
  // cascade) so a partial failure leaves a clear error instead of
  // silent FK violations on the next run.
  await prisma.report.deleteMany({
    where: {
      OR: [{ reportedById: { in: ids } }, { reviewedById: { in: ids } }],
    },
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

const makeUser = async (label: string): Promise<string> => {
  const email = `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const u = await prisma.user.create({
    data: { email, provider: 'email', emailVerified: true, name: `User ${label}` },
    select: { id: true },
  });
  return u.id;
};

const makeScholar = async (label: string): Promise<string> => {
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
    select: { id: true },
  });
  return u.id;
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' qa.service adversarial suite');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();

  // ─── 1. createPublicQuestion ────────────────────────────────
  console.log('── 1. createPublicQuestion ──');
  {
    const asker = await makeUser('create');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'I have a knee injury and cannot stand for long. What is the ruling?',
    });
    expectTruthy('returns id', q.id);
    expectEq('answer null for new question', q.answer, null);
    expectEq('isOwnQuestion true for asker', q.isOwnQuestion, true);
    expectTruthy('alias present', q.askerAlias);
    expectTruthy('alias formatted (6 digits)', /^Talib #\d{6}$/.test(q.askerAlias));
    expectEq('no askerId in response', 'askerId' in q, false);
  }

  // ─── 1b. Alias uniqueness ───────────────────────────────────
  console.log('\n── 1b. Alias uniqueness ──');
  {
    const askers = await Promise.all(
      Array.from({ length: 5 }, (_, i) => makeUser(`uniq-${i}`))
    );
    const aliases: string[] = [];
    for (let i = 0; i < 5; i++) {
      const q = await createPublicQuestion({
        askerId: askers[i] as string,

        body: `Body of uniqueness question ${i + 1}.`,
      });
      aliases.push(q.askerAlias);
    }
    const uniqueSet = new Set(aliases);
    expectEq('5 questions → 5 distinct aliases', uniqueSet.size, 5);
  }

  // ─── 2. Rate limit ──────────────────────────────────────────
  console.log('\n── 2. Rate limit ──');
  {
    const asker = await makeUser('ratelimit');
    for (let i = 0; i < 5; i++) {
      await createPublicQuestion({
        askerId: asker,

        body: `Body for question number ${i + 1}.`,
      });
    }
    await expectErr(
      '6th question in 24h → RATE_LIMITED',
      () => createPublicQuestion({
        askerId: asker,

        body: 'Body of the sixth attempt.',
      }),
      'RATE_LIMITED'
    );
  }

  // ─── 3. claimPublicQuestion ─────────────────────────────────
  console.log('\n── 3. claimPublicQuestion ──');
  let claimQId = '';
  {
    const asker = await makeUser('claim-asker');
    const scholar = await makeScholar('claim-scholar');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of claimable question.',
    });
    claimQId = q.id;
    const claimed = await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    expectTruthy('claim returns question', claimed.id);
  }
  {
    const asker = await makeUser('claim-race-asker');
    const s1 = await makeScholar('claim-race-s1');
    const s2 = await makeScholar('claim-race-s2');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of race condition.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: s1 });
    await expectErr(
      'second scholar cannot claim already-claimed',
      () => claimPublicQuestion({ questionId: q.id, scholarId: s2 }),
      'QUESTION_NOT_OPEN'
    );
  }
  {
    const asker = await makeUser('stale-asker');
    const s1 = await makeScholar('stale-s1');
    const s2 = await makeScholar('stale-s2');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of stale claim.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: s1 });
    await prisma.publicQuestion.update({
      where: { id: q.id },
      data: { claimedExpiresAt: new Date(Date.now() - 1000) },
    });
    await expectOk(
      'expired claim can be re-claimed',
      () => claimPublicQuestion({ questionId: q.id, scholarId: s2 })
    );
  }
  {
    await expectErr(
      'claim non-existent → QUESTION_NOT_FOUND',
      () => claimPublicQuestion({ questionId: 'nonexistent-id-xyz', scholarId: claimQId }),
      'QUESTION_NOT_FOUND'
    );
  }

  // ─── 3b. Queue visibility with own claims ──────────────────
  console.log('\n── 3b. Queue visibility ──');
  {
    const asker = await makeUser('queue-expired-asker');
    const scholar = await makeScholar('queue-expired-scholar');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of expired queue question.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    // Force the claim to expire
    await prisma.publicQuestion.update({
      where: { id: q.id },
      data: { claimedExpiresAt: new Date(Date.now() - 1000) },
    });
    const queueExp = await listScholarQueue({ scholarId: scholar, page: 1, limit: 50 });
    const expiredItem = queueExp.items.find((i) => i.id === q.id);
    expectTruthy('expired claim still visible in queue', expiredItem);
    expectEq('expired claim shows claimedByMe false', expiredItem?.claimedByMe, false);
  }

  // ─── 3c. heartbeatClaim ─────────────────────────────────────
  console.log('\n── 3c. heartbeatClaim ──');
  {
    const asker = await makeUser('hb-asker');
    const scholar = await makeScholar('hb-scholar');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Heartbeat test question body.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });

    const before = await prisma.publicQuestion.findUnique({
      where: { id: q.id },
      select: { claimedExpiresAt: true },
    });

    // Small delay so the new expiry is measurably different.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const result = await heartbeatClaim({ questionId: q.id, scholarId: scholar });

    expectTruthy('heartbeat returns expiresAt', result.expiresAt);

    const after = await prisma.publicQuestion.findUnique({
      where: { id: q.id },
      select: { claimedExpiresAt: true },
    });
    expectTruthy(
      'expiresAt advanced forward',
      (after?.claimedExpiresAt?.getTime() ?? 0) > (before?.claimedExpiresAt?.getTime() ?? 0)
    );
  }
  {
    // Heartbeat from a scholar who never claimed → NOT_CLAIMED_BY_YOU
    const asker = await makeUser('hb-noclaim-asker');
    const scholar = await makeScholar('hb-noclaim-scholar');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Heartbeat without claim body.',
    });
    await expectErr(
      'heartbeat without claim → QUESTION_NOT_CLAIMED_BY_YOU',
      () => heartbeatClaim({ questionId: q.id, scholarId: scholar }),
      'QUESTION_NOT_CLAIMED_BY_YOU'
    );
  }
  {
    // Heartbeat from a different scholar → NOT_CLAIMED_BY_YOU
    const asker = await makeUser('hb-other-asker');
    const s1 = await makeScholar('hb-other-s1');
    const s2 = await makeScholar('hb-other-s2');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Heartbeat wrong scholar body.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: s1 });
    await expectErr(
      'other scholar heartbeat → QUESTION_NOT_CLAIMED_BY_YOU',
      () => heartbeatClaim({ questionId: q.id, scholarId: s2 }),
      'QUESTION_NOT_CLAIMED_BY_YOU'
    );
  }
  {
    // Heartbeat on an answered question → ALREADY_ANSWERED
    const asker = await makeUser('hb-answered-asker');
    const scholar = await makeScholar('hb-answered-scholar');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Heartbeat after answered body.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    await submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'The answer.' });
    await expectErr(
      'heartbeat on answered → ALREADY_ANSWERED',
      () => heartbeatClaim({ questionId: q.id, scholarId: scholar }),
      'ALREADY_ANSWERED'
    );
  }
  {
    // Heartbeat on non-existent → QUESTION_NOT_FOUND
    const scholar = await makeScholar('hb-missing-scholar');
    await expectErr(
      'heartbeat on missing → QUESTION_NOT_FOUND',
      () => heartbeatClaim({ questionId: 'doesnotexist-xyz', scholarId: scholar }),
      'QUESTION_NOT_FOUND'
    );
  }

  // ─── 4. submitPublicAnswer ──────────────────────────────────
  console.log('\n── 4. submitPublicAnswer ──');
  {
    const asker = await makeUser('answer-asker');
    const scholar = await makeScholar('answer-scholar');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Body for answer test.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    const answered = await submitPublicAnswer({
      questionId: q.id,
      scholarId: scholar,
      body: 'The answer is that it is permissible under these conditions.',
    });
    expectTruthy('answer attached', answered.answer);
    expectEq('answer body stored', answered.answer?.body, 'The answer is that it is permissible under these conditions.');
    expectEq('scholar name visible', answered.answer?.scholar.name, 'Scholar answer-scholar');
    expectEq('scholar isVerified true', answered.answer?.scholar.isVerified, true);
    expectEq('no askerId leak', 'askerId' in answered, false);
  }
  {
    // Soft claim: submitting without a prior claim is ALLOWED.
    // The claim is advisory, not a lock. First-submit-wins applies.
    const asker = await makeUser('answer-noclaim-asker');
    const scholar = await makeScholar('answer-noclaim-scholar');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Body for no claim.',
    });
    await expectOk(
      'submit without prior claim succeeds (soft-claim)',
      () => submitPublicAnswer({
        questionId: q.id,
        scholarId: scholar,
        body: 'Direct answer without ever claiming.',
      })
    );
  }
  {
    // Soft claim: an expired claim does NOT block submission.
    // This is the whole point — no timer-based rejection of work.
    const asker = await makeUser('answer-expired-asker');
    const scholar = await makeScholar('answer-expired-scholar');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Body for expired claim answer.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    await prisma.publicQuestion.update({
      where: { id: q.id },
      data: { claimedExpiresAt: new Date(Date.now() - 1000) },
    });
    await expectOk(
      'expired claim can still submit (soft-claim)',
      () => submitPublicAnswer({
        questionId: q.id,
        scholarId: scholar,
        body: 'Late answer attempt after claim expired.',
      })
    );
  }
  {
    // Soft claim: another scholar CAN submit while question is claimed
    // by someone else. First-submit-wins. The unique constraint on
    // public_answers.questionId is the atomic arbiter.
    const asker = await makeUser('answer-wrong-asker');
    const s1 = await makeScholar('answer-wrong-s1');
    const s2 = await makeScholar('answer-wrong-s2');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Body for wrong scholar.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: s1 });
    await expectOk(
      'other scholar can submit during claim window (soft-claim)',
      () => submitPublicAnswer({
        questionId: q.id,
        scholarId: s2,
        body: 'Second scholar submitting while first holds claim.',
      })
    );
  }
  {
    const scholar = await makeScholar('self-answer-scholar');
    const q = await createPublicQuestion({
      askerId: scholar,
      body: 'Body of scholar own question.',
    });
    // Bypass claim guard via direct DB write to test the answer-layer defense.
    await prisma.publicQuestion.update({
      where: { id: q.id },
      data: {
        status: 'CLAIMED',
        claimedById: scholar,
        claimedAt: new Date(),
        claimedExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
    await expectErr(
      'cannot answer own question → CANNOT_ANSWER_OWN_QUESTION',
      () => submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'Answering my own question.' }),
      'CANNOT_ANSWER_OWN_QUESTION'
    );
  }
  {
    // Second submit on an answered question → ALREADY_ANSWERED via
    // the status check (or via P2002 if it races).
    const asker = await makeUser('answer-twice-asker');
    const scholar = await makeScholar('answer-twice-scholar');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Body for answer twice.',
    });
    await submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'First answer.' });
    await expectErr(
      'second answer attempt → ALREADY_ANSWERED',
      () => submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'Second answer attempt.' }),
      'ALREADY_ANSWERED'
    );
  }
  {
    // Concurrent submits from two scholars — exactly one wins via
    // the UNIQUE(questionId) constraint.
    const asker = await makeUser('answer-race-asker');
    const s1 = await makeScholar('answer-race-s1');
    const s2 = await makeScholar('answer-race-s2');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Body for concurrent submit race.',
    });
    const results = await Promise.allSettled([
      submitPublicAnswer({ questionId: q.id, scholarId: s1, body: 'From scholar one.' }),
      submitPublicAnswer({ questionId: q.id, scholarId: s2, body: 'From scholar two.' }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
    expectEq('exactly one concurrent submit succeeds', fulfilled, 1);
  }


  // ─── 5. closePublicQuestion ─────────────────────────────────
  console.log('\n── 5. closePublicQuestion ──');
  {
    const asker = await makeUser('close');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of closable question.',
    });
    await expectOk('asker closes own question', () => closePublicQuestion({ questionId: q.id, userId: asker }));
    await expectOk('close is idempotent', () => closePublicQuestion({ questionId: q.id, userId: asker }));

    const other = await makeUser('close-other');
    const q2 = await createPublicQuestion({
      askerId: asker,

      body: 'Another body here.',
    });
    await expectErr(
      'non-asker cannot close → NOT_YOUR_QUESTION',
      () => closePublicQuestion({ questionId: q2.id, userId: other }),
      'NOT_YOUR_QUESTION'
    );
  }
  {
    const asker = await makeUser('close-answered');
    const scholar = await makeScholar('close-answered-scholar');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body for close-answered.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    await submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'The answer.' });
    await expectOk(
      'close answered question → no-op success',
      () => closePublicQuestion({ questionId: q.id, userId: asker })
    );
  }

  // ─── 6. deletePublicQuestion ────────────────────────────────
  console.log('\n── 6. deletePublicQuestion ──');
  {
    const asker = await makeUser('delete-open');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of deletable question.',
    });
    await expectOk('delete unanswered question', () => deletePublicQuestion({ questionId: q.id, userId: asker }));
    const after = await prisma.publicQuestion.findUnique({ where: { id: q.id } });
    expectEq('row removed', after, null);
  }
  {
    const asker = await makeUser('delete-answered');
    const scholar = await makeScholar('delete-answered-scholar');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of answered delete attempt.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    await submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'Answer that locks the question.' });
    await expectErr(
      'cannot delete answered → CANNOT_DELETE_ANSWERED',
      () => deletePublicQuestion({ questionId: q.id, userId: asker }),
      'CANNOT_DELETE_ANSWERED'
    );
  }
  {
    const asker = await makeUser('delete-notown');
    const other = await makeUser('delete-notown-other');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body not own.',
    });
    await expectErr(
      'non-asker cannot delete → NOT_YOUR_QUESTION',
      () => deletePublicQuestion({ questionId: q.id, userId: other }),
      'NOT_YOUR_QUESTION'
    );
  }

  // ─── 7. getPublicQuestionById ───────────────────────────────
  console.log('\n── 7. getPublicQuestionById ──');
  {
    const asker = await makeUser('getbyid');
    const scholar = await makeScholar('getbyid-scholar');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body for get by id.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    await submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'The answer to get by id.' });

    const detail = await getPublicQuestionById(q.id, null);
    expectEq('status ANSWERED visible', detail.status, 'ANSWERED');
    expectEq('answeredAt present', typeof detail.answeredAt, 'string');
    expectEq('anonymous viewer: isOwnQuestion false', detail.isOwnQuestion, false);

    const detailAsker = await getPublicQuestionById(q.id, asker);
    expectEq('asker sees isOwnQuestion true', detailAsker.isOwnQuestion, true);
  }
  {
    const asker = await makeUser('getbyid-open-asker');
    const stranger = await makeUser('getbyid-open-stranger');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body for open question.',
    });

    let asStrangerErr: QaError | null = null;
    try {
      await getPublicQuestionById(q.id, stranger);
    } catch (err) {
      if (err instanceof QaError) asStrangerErr = err;
    }
    expectTruthy('stranger blocked from open question', asStrangerErr !== null);
    if (asStrangerErr) expectEq('correct code', asStrangerErr.code, 'QUESTION_NOT_FOUND');

    const asAsker = await getPublicQuestionById(q.id, asker);
    expectEq('asker sees own open question', asAsker.status, 'OPEN');
  }

  // ─── 8. listPublicFeed ──────────────────────────────────────
  console.log('\n── 8. listPublicFeed ──');
  {
    const feed = await listPublicFeed({ page: 1, limit: 50, viewerUserId: null });
    expectTruthy('feed has items', feed.items.length >= 1);
    for (const item of feed.items) {
      expectEq(`every feed item is answered (${item.id})`, item.answer !== null, true);
    }
    expectTruthy('pagination shape', 'pagination' in feed);
  }

  // ─── 9. searchPublicQuestions ───────────────────────────────
  console.log('\n── 9. searchPublicQuestions ──');
  {
    const asker = await makeUser('search-asker');
    const scholar = await makeScholar('search-scholar');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'I travel frequently on business and would like to know the ruling on combining prayers.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    await submitPublicAnswer({
      questionId: q.id,
      scholarId: scholar,
      body: 'Yes, combining is permissible when travelling according to the majority of scholars.',
    });

    const hit = await searchPublicQuestions({
      q: 'combining prayers',
      page: 1,
      limit: 20,
      viewerUserId: null,
    });
    expectTruthy('search finds the question', hit.items.some((i) => i.id === q.id));
  }
  {
    const miss = await searchPublicQuestions({
      q: 'zzzzz nonexistent',
      page: 1,
      limit: 20,
      viewerUserId: null,
    });
    expectEq('nonsense query → empty', miss.items.length, 0);
  }
  {
    const short = await searchPublicQuestions({
      q: 'a',
      page: 1,
      limit: 20,
      viewerUserId: null,
    });
    expectEq('1-char query → empty', short.items.length, 0);
  }

  // ─── 9b. Search includes answer content ────────────────────
  console.log('\n── 9b. Search includes answer body ──');
  {
    const asker = await makeUser('search-answer-only-asker');
    const scholar = await makeScholar('search-answer-only-scholar');
    const uniqueWord = `xyzquranic${Date.now()}`;
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'This question does not mention the special term.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    await submitPublicAnswer({
      questionId: q.id,
      scholarId: scholar,
      body: `The answer mentions ${uniqueWord} which is only in the body of the answer.`,
    });

    const hit = await searchPublicQuestions({
      q: uniqueWord,
      page: 1,
      limit: 20,
      viewerUserId: null,
    });
    expectTruthy('search finds question by answer-body term', hit.items.some((i) => i.id === q.id));
  }

  // ─── 10. listMyPublicQuestions ──────────────────────────────
  console.log('\n── 10. listMyPublicQuestions ──');
  {
    const asker = await makeUser('myquestions');
    const scholar = await makeScholar('myquestions-scholar');
    const q1 = await createPublicQuestion({
      askerId: asker,

      body: 'Body of my first question.',
    });
    await createPublicQuestion({
      askerId: asker,

      body: 'Body of my second question.',
    });
    await claimPublicQuestion({ questionId: q1.id, scholarId: scholar });
    await submitPublicAnswer({ questionId: q1.id, scholarId: scholar, body: 'My answer to first.' });

    const mine = await listMyPublicQuestions({ userId: asker, page: 1, limit: 20 });
    expectEq('two questions', mine.items.length, 2);
    const answered = mine.items.find((i) => i.id === q1.id);
    expectEq('answered question shows scholar name', answered?.answerScholarName, 'Scholar myquestions-scholar');
    expectEq('answered question shows answer body', answered?.answerBody, 'My answer to first.');
  }

  // ─── 11. listScholarQueue ───────────────────────────────────
  console.log('\n── 11. listScholarQueue ──');
  {
    const asker = await makeUser('queue-asker');
    const scholar = await makeScholar('queue-scholar');
    const q1 = await createPublicQuestion({
      askerId: asker,

      body: 'Body of queue question one.',
    });
    await createPublicQuestion({
      askerId: asker,

      body: 'Body of queue question two.',
    });

    const queue = await listScholarQueue({ scholarId: scholar, page: 1, limit: 50 });
    expectTruthy('queue has open questions', queue.items.length >= 2);

    await claimPublicQuestion({ questionId: q1.id, scholarId: scholar });
    const queueAfter = await listScholarQueue({ scholarId: scholar, page: 1, limit: 50 });
    const claimedItem = queueAfter.items.find((i) => i.id === q1.id);
    expectEq('claimed by me flag set', claimedItem?.claimedByMe, true);
  }
  {
    const scholar = await makeScholar('queue-self-asker');
    await createPublicQuestion({
      askerId: scholar,

      body: 'Body of own queue question.',
    });
    const queue = await listScholarQueue({ scholarId: scholar, page: 1, limit: 50 });
    const own = queue.items.find((i) => i.body === 'Scholar own queue question');
    expectEq('own question not in queue', own, undefined);
  }

  // ─── 12. reportContent ─────────────────────────────────────
  console.log('\n── 12. reportContent ──');
  {
    const asker = await makeUser('report-asker');
    const reporter = await makeUser('report-reporter');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of reportable question.',
    });

    await expectOk(
      'report a question',
      () => reportContent({
        reporterId: reporter,
        targetType: 'PUBLIC_QUESTION',
        targetId: q.id,
        reason: 'SPAM',
      })
    );

    await expectOk(
      'duplicate report is silent no-op',
      () => reportContent({
        reporterId: reporter,
        targetType: 'PUBLIC_QUESTION',
        targetId: q.id,
        reason: 'SPAM',
      })
    );

    const reports = await prisma.report.findMany({ where: { targetId: q.id } });
    expectEq('only one report row created', reports.length, 1);
  }
  {
    const asker = await makeUser('report-self-asker');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of own report question.',
    });
    await expectErr(
      'cannot report own content',
      () => reportContent({
        reporterId: asker,
        targetType: 'PUBLIC_QUESTION',
        targetId: q.id,
        reason: 'SPAM',
      }),
      'CANNOT_REPORT_OWN_CONTENT'
    );
  }

  // ─── 13. QaError ───────────────────────────────────────────
  console.log('\n── 13. QaError shape ──');
  {
    const e = new QaError('QUESTION_NOT_FOUND', 'msg');
    expectEq('has code', e.code, 'QUESTION_NOT_FOUND');
    expectEq('name', e.name, 'QaError');
    expectEq('instanceof Error', e instanceof Error, true);
  }

  // ─── 14. Input validation ───────────────────────────────────
  console.log('\n── 14. Input validation ──');
  {
    const asker = await makeUser('validate-body');
    await expectErr('empty body → INVALID_INPUT',
      () => createPublicQuestion({ askerId: asker, body: '' }),
      'INVALID_INPUT');
    await expectErr('whitespace-only body → INVALID_INPUT',
      () => createPublicQuestion({ askerId: asker, body: '     ' }),
      'INVALID_INPUT');
    await expectErr('15001-char body → INVALID_INPUT',
      () => createPublicQuestion({ askerId: asker, body: 'b'.repeat(15001) }),
      'INVALID_INPUT');
    await expectOk('15000-char body accepted',
      () => createPublicQuestion({ askerId: asker, body: 'b'.repeat(15000) }));
    await expectErr('null byte in body → INVALID_INPUT',
      () => createPublicQuestion({ askerId: asker, body: 'a\u0000b' }),
      'INVALID_INPUT');
  }
  {
    const asker = await makeUser('validate-unicode');
    await expectOk('Arabic + emoji body accepted',
      () => createPublicQuestion({
        askerId: asker,
        body: 'ما حكم صلاة المسافر؟ 🕌 هذا سؤال طويل نسبياً يشرح الحالة بالتفصيل.',
      }));
  }
  {
    const asker = await makeUser('validate-answer');
    const scholar = await makeScholar('validate-answer-scholar');
    const q = await createPublicQuestion({
      askerId: asker,
      body: 'Body of answer validation.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    await expectErr('empty answer → INVALID_INPUT',
      () => submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: '' }),
      'INVALID_INPUT');
    await expectErr('15001-char answer → INVALID_INPUT',
      () => submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'c'.repeat(15001) }),
      'INVALID_INPUT');
  }

  // ─── 15. Self-claim prevention ──────────────────────────────
  console.log('\n── 15. Self-claim prevention ──');
  {
    const scholar = await makeScholar('selfclaim');
    const q = await createPublicQuestion({
      askerId: scholar,

      body: 'Body of scholar own question.',
    });
    await expectErr('scholar cannot claim own question → CANNOT_CLAIM_OWN_QUESTION',
      () => claimPublicQuestion({ questionId: q.id, scholarId: scholar }),
      'CANNOT_CLAIM_OWN_QUESTION');
  }

  // ─── 16. Concurrency ────────────────────────────────────────
  console.log('\n── 16. Concurrency ──');
  {
    // Two scholars claim the same question in parallel; exactly one wins.
    const asker = await makeUser('concur-claim-asker');
    const s1 = await makeScholar('concur-claim-s1');
    const s2 = await makeScholar('concur-claim-s2');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of concurrent claim.',
    });
    const results = await Promise.allSettled([
      claimPublicQuestion({ questionId: q.id, scholarId: s1 }),
      claimPublicQuestion({ questionId: q.id, scholarId: s2 }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
    expectEq('exactly one claim succeeds', fulfilled, 1);
  }
  {
    // Two answers submitted in parallel; exactly one succeeds.
    const asker = await makeUser('concur-answer-asker');
    const scholar = await makeScholar('concur-answer-scholar');
    const q = await createPublicQuestion({
      askerId: asker,

      body: 'Body of concurrent answer.',
    });
    await claimPublicQuestion({ questionId: q.id, scholarId: scholar });
    const results = await Promise.allSettled([
      submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'First parallel answer.' }),
      submitPublicAnswer({ questionId: q.id, scholarId: scholar, body: 'Second parallel answer.' }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
    // One succeeds, one fails with ALREADY_ANSWERED or similar.
    expectEq('exactly one parallel answer succeeds', fulfilled, 1);
  }

  // ─── 17. SQL injection / search safety ──────────────────────
  console.log('\n── 17. Search safety ──');
  {
    const injections = [
      "'; DROP TABLE users; --",
      '" OR "1"="1',
      '+test* +-- -',
      '~~~~~',
      '" < > ( ) ~ * @ test',
      'a'.repeat(1000),
    ];
    for (const payload of injections) {
      await expectOk(
        `search handles payload: ${payload.slice(0, 30)}...`,
        () => searchPublicQuestions({ q: payload, page: 1, limit: 20, viewerUserId: null })
      );
    }
    // And the users table still exists.
    const userCount = await prisma.user.count();
    expectTruthy('users table intact after payloads', userCount > 0);
  }

  // ─── 18. Pagination edges ───────────────────────────────────
  console.log('\n── 18. Pagination edges ──');
  {
    const r1 = await listPublicFeed({ page: 0, limit: 20, viewerUserId: null });
    expectEq('page 0 → clamped to 1', r1.pagination.page, 1);
    const r2 = await listPublicFeed({ page: -5, limit: 20, viewerUserId: null });
    expectEq('page -5 → clamped to 1', r2.pagination.page, 1);
    const r3 = await listPublicFeed({ page: 1, limit: 0, viewerUserId: null });
    expectEq('limit 0 → default', r3.pagination.limit, 20);
    const r4 = await listPublicFeed({ page: 1, limit: 999, viewerUserId: null });
    expectEq('limit 999 → capped to 50', r4.pagination.limit, 50);
    const r5 = await listPublicFeed({ page: NaN, limit: 20, viewerUserId: null });
    expectEq('page NaN → clamped to 1', r5.pagination.page, 1);
    const r6 = await listPublicFeed({ page: 1, limit: NaN, viewerUserId: null });
    expectEq('limit NaN → default', r6.pagination.limit, 20);
    const r7 = await listPublicFeed({ page: 1.5, limit: 20, viewerUserId: null });
    expectEq('page 1.5 → clamped to 1', r7.pagination.page, 1);
  }

  // ─── 19. Report on non-existent target ─────────────────────
  console.log('\n── 19. Report edge cases ──');
  {
    const reporter = await makeUser('report-nonexistent');
    await expectErr('report missing question → QUESTION_NOT_FOUND',
      () => reportContent({
        reporterId: reporter,
        targetType: 'PUBLIC_QUESTION',
        targetId: 'doesnotexist123',
        reason: 'SPAM',
      }),
      'QUESTION_NOT_FOUND');
    await expectErr('report missing answer → QUESTION_NOT_FOUND',
      () => reportContent({
        reporterId: reporter,
        targetType: 'PUBLIC_ANSWER',
        targetId: 'doesnotexist456',
        reason: 'SPAM',
      }),
      'QUESTION_NOT_FOUND');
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
