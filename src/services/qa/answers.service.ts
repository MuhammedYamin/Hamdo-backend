import { prisma } from '../../lib/prisma.js';
import {
  QaError,
  CLAIM_TTL_MS,
  SEARCH_MAX_LIMIT,
  SEARCH_DEFAULT_LIMIT,
} from './errors.js';
import {
  validateBody,
  normalizePage,
  normalizeLimit,
  toQuestionSummary,
  type PublicQuestionSummary,
  type ScholarQueueItem,
  type Paginated,
  type QuestionRow,
} from './shared.js';

// ─────────────────────────────────────────────
// claimPublicQuestion (soft-claim)
//
// Advisory only. Scholar taps "Answer" → they're marked as the active
// claimant for 15 min. Their composer heartbeats to renew. If heartbeats
// stop, the claim lapses and other scholars see the question again. The
// original claimant can STILL submit — the claim is not a lock.
//
// Self-claim rejected atomically via askerId: { not: ... } in the WHERE.
// ─────────────────────────────────────────────

export interface ClaimPublicQuestionInput {
  questionId: string;
  scholarId: string;
}

export const claimPublicQuestion = async (
  input: ClaimPublicQuestionInput
): Promise<PublicQuestionSummary> => {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CLAIM_TTL_MS);

  const result = await prisma.publicQuestion.updateMany({
    where: {
      id: input.questionId,
      askerId: { not: input.scholarId },
      OR: [
        { status: 'OPEN' },
        { status: 'CLAIMED', claimedExpiresAt: { lt: now } },
        { status: 'CLAIMED', claimedById: input.scholarId },
      ],
    },
    data: {
      status: 'CLAIMED',
      claimedById: input.scholarId,
      claimedAt: now,
      claimedExpiresAt: expiresAt,
    },
  });

  if (result.count === 0) {
    const q = await prisma.publicQuestion.findUnique({
      where: { id: input.questionId },
      select: { askerId: true, status: true, claimedById: true, claimedExpiresAt: true },
    });
    if (!q) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');
    if (q.askerId === input.scholarId) {
      throw new QaError(
        'CANNOT_CLAIM_OWN_QUESTION',
        'You cannot claim your own question'
      );
    }
    if (q.status === 'ANSWERED') {
      throw new QaError('ALREADY_ANSWERED', 'This question already has an answer');
    }
    if (q.status === 'CLOSED') {
      throw new QaError('QUESTION_NOT_OPEN', 'Question is closed');
    }
    // Someone else holds the claim
    throw new QaError('QUESTION_NOT_OPEN', 'Question is currently claimed by another scholar');
  }

  const row = await prisma.publicQuestion.findUnique({
    where: { id: input.questionId },
    include: { answer: { include: { scholar: true } } },
  });
  if (!row) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');

  return toQuestionSummary(row as QuestionRow, input.scholarId);
};

// ─────────────────────────────────────────────
// heartbeatClaim
//
// Scholar's composer calls this every ~5 min while open. Renews the
// claim window. Fails if the scholar no longer holds the claim (either
// because they never claimed, or the claim lapsed and someone else took
// it, or it's already answered/closed).
//
// Failing heartbeat does NOT block submission — the composer still lets
// the scholar submit, and first-submit-wins applies.
// ─────────────────────────────────────────────

export interface HeartbeatClaimInput {
  questionId: string;
  scholarId: string;
}

export interface HeartbeatClaimResult {
  expiresAt: string;
}

export const heartbeatClaim = async (
  input: HeartbeatClaimInput
): Promise<HeartbeatClaimResult> => {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CLAIM_TTL_MS);

  const result = await prisma.publicQuestion.updateMany({
    where: {
      id: input.questionId,
      claimedById: input.scholarId,
      status: 'CLAIMED',
    },
    data: { claimedExpiresAt: expiresAt },
  });

  if (result.count === 0) {
    const q = await prisma.publicQuestion.findUnique({
      where: { id: input.questionId },
      select: { status: true, claimedById: true },
    });
    if (!q) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');
    if (q.status === 'ANSWERED') {
      throw new QaError('ALREADY_ANSWERED', 'This question has already been answered');
    }
    if (q.status === 'CLOSED') {
      throw new QaError('QUESTION_NOT_OPEN', 'Question is closed');
    }
    throw new QaError(
      'QUESTION_NOT_CLAIMED_BY_YOU',
      'You no longer hold the claim on this question'
    );
  }

  return { expiresAt: expiresAt.toISOString() };
};

// ─────────────────────────────────────────────
// submitPublicAnswer (soft-claim, first-submit-wins)
//
// No timer gate. No claim-owner gate. The UNIQUE constraint on
// public_answers.questionId is the atomic arbiter: whichever INSERT
// commits first becomes THE answer. A concurrent loser gets P2002
// which maps to ALREADY_ANSWERED.
//
// This means:
//   - Slow scholars don't lose work
//   - Offline-then-returning scholars don't lose work
//   - Two scholars submitting simultaneously → exactly one wins
//   - No artificial time pressure
// ─────────────────────────────────────────────

export interface SubmitPublicAnswerInput {
  questionId: string;
  scholarId: string;
  body: string;
}

export const submitPublicAnswer = async (
  input: SubmitPublicAnswerInput
): Promise<PublicQuestionSummary> => {
  const body = validateBody(input.body, 'Answer');

  return prisma.$transaction(async (tx) => {
    const question = await tx.publicQuestion.findUnique({
      where: { id: input.questionId },
      select: { id: true, askerId: true, status: true },
    });

    if (!question) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');

    if (question.askerId === input.scholarId) {
      throw new QaError(
        'CANNOT_ANSWER_OWN_QUESTION',
        'You cannot answer your own question'
      );
    }
    if (question.status === 'ANSWERED') {
      throw new QaError('ALREADY_ANSWERED', 'This question already has an answer');
    }
    if (question.status === 'CLOSED') {
      throw new QaError('QUESTION_NOT_OPEN', 'Question is closed');
    }

    try {
      await tx.publicAnswer.create({
        data: {
          questionId: input.questionId,
          scholarId: input.scholarId,
          body,
        },
      });
    } catch (err) {
      // Unique constraint on questionId — another scholar's INSERT
      // committed first. This is the atomic arbiter.
      if ((err as { code?: string }).code === 'P2002') {
        throw new QaError('ALREADY_ANSWERED', 'Another scholar already answered this question');
      }
      throw err;
    }

    const updated = await tx.publicQuestion.update({
      where: { id: input.questionId },
      data: { status: 'ANSWERED', answeredAt: new Date() },
      include: { answer: { include: { scholar: true } } },
    });

    return toQuestionSummary(updated as QuestionRow, input.scholarId);
  });
};

// ─────────────────────────────────────────────
// listScholarQueue
// ─────────────────────────────────────────────

export interface ListScholarQueueInput {
  scholarId: string;
  page: number;
  limit: number;
}

export const listScholarQueue = async (
  input: ListScholarQueueInput
): Promise<Paginated<ScholarQueueItem>> => {
  const page = normalizePage(input.page);
  const limit = normalizeLimit(input.limit, SEARCH_MAX_LIMIT, SEARCH_DEFAULT_LIMIT);
  const skip = (page - 1) * limit;
  const now = new Date();

  const where = {
    askerId: { not: input.scholarId },
    OR: [
      { status: 'OPEN' as const },
      { status: 'CLAIMED' as const, claimedExpiresAt: { lt: now } },
      {
        status: 'CLAIMED' as const,
        claimedById: input.scholarId,
        claimedExpiresAt: { gte: now },
      },
    ],
  };

  const [rows, total] = await Promise.all([
    prisma.publicQuestion.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip,
      take: limit,
    }),
    prisma.publicQuestion.count({ where }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      askerAlias: r.askerAlias,
      body: r.body,
      createdAt: r.createdAt.toISOString(),
      claimedByMe:
        r.claimedById === input.scholarId &&
        r.claimedExpiresAt !== null &&
        r.claimedExpiresAt.getTime() > now.getTime(),
      claimExpiresAt: r.claimedExpiresAt ? r.claimedExpiresAt.toISOString() : null,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasMore: page * limit < total,
    },
  };
};
