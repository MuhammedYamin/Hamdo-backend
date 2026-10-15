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
// claimPublicQuestion
//
// Atomically claim an OPEN question, or a CLAIMED one whose window
// expired. Self-claim is rejected atomically via `askerId: { not: ... }`
// inside the WHERE — no separate read-check-then-write.
//
// On count === 0 we run a diagnostic query to produce a specific error
// so the UI can show "you can't claim your own question" vs "already
// claimed" vs "not found".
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
      select: { askerId: true, status: true },
    });
    if (!q) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');
    if (q.askerId === input.scholarId) {
      throw new QaError(
        'CANNOT_CLAIM_OWN_QUESTION',
        'You cannot claim your own question'
      );
    }
    throw new QaError('QUESTION_NOT_OPEN', 'Question is not available to claim');
  }

  const row = await prisma.publicQuestion.findUnique({
    where: { id: input.questionId },
    include: { answer: { include: { scholar: true } } },
  });
  if (!row) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');

  return toQuestionSummary(row as QuestionRow, input.scholarId);
};

// ─────────────────────────────────────────────
// submitPublicAnswer
//
// Transactional: verify claim validity + create answer + flip question
// to ANSWERED. Two scholars cannot both answer the same question.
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
    if (question.status !== 'CLAIMED' || question.claimedById !== input.scholarId) {
      throw new QaError(
        'QUESTION_NOT_CLAIMED_BY_YOU',
        'You must claim this question before answering'
      );
    }
    if (!question.claimedExpiresAt || question.claimedExpiresAt.getTime() <= Date.now()) {
      throw new QaError('CLAIM_EXPIRED', 'Your claim on this question has expired');
    }

    await tx.publicAnswer.create({
      data: {
        questionId: input.questionId,
        scholarId: input.scholarId,
        body,
      },
    });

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
      title: r.title,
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
