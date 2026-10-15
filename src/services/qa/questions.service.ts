import { prisma } from '../../lib/prisma.js';
import {
  QaError,
  PUBLIC_QUESTION_DAILY_LIMIT,
  RATE_WINDOW_MS,
  ALIAS_MAX_ATTEMPTS,
  SEARCH_MAX_LIMIT,
  SEARCH_DEFAULT_LIMIT,
} from './errors.js';
import {
  buildAlias,
  validateTitle,
  validateBody,
  normalizePage,
  normalizeLimit,
  toQuestionSummary,
  type PublicQuestionSummary,
  type PublicQuestionDetail,
  type MyQuestionItem,
  type Paginated,
  type QuestionRow,
} from './shared.js';

// ─────────────────────────────────────────────
// createPublicQuestion
// ─────────────────────────────────────────────

export interface CreatePublicQuestionInput {
  askerId: string;
  title: string;
  body: string;
}

export const createPublicQuestion = async (
  input: CreatePublicQuestionInput
): Promise<PublicQuestionSummary> => {
  const title = validateTitle(input.title);
  const body = validateBody(input.body);

  const since = new Date(Date.now() - RATE_WINDOW_MS);
  const recentCount = await prisma.publicQuestion.count({
    where: { askerId: input.askerId, createdAt: { gte: since } },
  });
  if (recentCount >= PUBLIC_QUESTION_DAILY_LIMIT) {
    throw new QaError(
      'RATE_LIMITED',
      `You can ask at most ${PUBLIC_QUESTION_DAILY_LIMIT} public questions per 24 hours`
    );
  }

  for (let attempt = 0; attempt < ALIAS_MAX_ATTEMPTS; attempt++) {
    const alias = buildAlias();
    try {
      const row = await prisma.publicQuestion.create({
        data: {
          askerId: input.askerId,
          askerAlias: alias,
          title,
          body,
          status: 'OPEN',
        },
        include: { answer: { include: { scholar: true } } },
      });
      return toQuestionSummary(row as QuestionRow, input.askerId);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'P2002') continue; // alias collision — retry
      if (code === 'P2003') {
        // FK violation — the askerId doesn't exist. Should never happen
        // for authenticated callers, but a stale token or a bug could
        // produce it. Clean error beats a raw driver message.
        throw new QaError('INVALID_INPUT', 'Referenced user does not exist');
      }
      throw err;
    }
  }

  throw new QaError(
    'DB_ERROR',
    'Could not allocate a unique alias after multiple attempts'
  );
};

// ─────────────────────────────────────────────
// closePublicQuestion
// ─────────────────────────────────────────────

export interface ClosePublicQuestionInput {
  questionId: string;
  userId: string;
}

export const closePublicQuestion = async (
  input: ClosePublicQuestionInput
): Promise<void> => {
  const q = await prisma.publicQuestion.findUnique({
    where: { id: input.questionId },
    select: { askerId: true, status: true },
  });

  if (!q) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');
  if (q.askerId !== input.userId) {
    throw new QaError('NOT_YOUR_QUESTION', 'You can only close your own question');
  }
  if (q.status === 'CLOSED') return;
  if (q.status === 'ANSWERED') return;

  await prisma.publicQuestion.update({
    where: { id: input.questionId },
    data: { status: 'CLOSED', closedAt: new Date() },
  });
};

// ─────────────────────────────────────────────
// deletePublicQuestion
// ─────────────────────────────────────────────

export interface DeletePublicQuestionInput {
  questionId: string;
  userId: string;
}

export const deletePublicQuestion = async (
  input: DeletePublicQuestionInput
): Promise<void> => {
  const q = await prisma.publicQuestion.findUnique({
    where: { id: input.questionId },
    select: {
      askerId: true,
      status: true,
      answer: { select: { id: true } },
    },
  });

  if (!q) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');
  if (q.askerId !== input.userId) {
    throw new QaError('NOT_YOUR_QUESTION', 'You can only delete your own question');
  }

  const answered = q.status === 'ANSWERED' || q.answer !== null;
  if (answered) {
    throw new QaError(
      'CANNOT_DELETE_ANSWERED',
      'Answered questions cannot be deleted. You can close them instead.'
    );
  }

  await prisma.publicQuestion.delete({ where: { id: input.questionId } });
};

// ─────────────────────────────────────────────
// getPublicQuestionById
// ─────────────────────────────────────────────

export const getPublicQuestionById = async (
  id: string,
  viewerUserId: string | null
): Promise<PublicQuestionDetail> => {
  const row = await prisma.publicQuestion.findUnique({
    where: { id },
    include: { answer: { include: { scholar: true } } },
  });

  if (!row) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');

  const isAnswered = row.status === 'ANSWERED' || row.status === 'CLOSED';
  const isAsker = viewerUserId !== null && viewerUserId === row.askerId;
  if (!isAnswered && !isAsker) {
    throw new QaError('QUESTION_NOT_FOUND', 'Question not found');
  }

  const base = toQuestionSummary(row as QuestionRow, viewerUserId);
  return {
    ...base,
    status: row.status as PublicQuestionDetail['status'],
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
  };
};

// ─────────────────────────────────────────────
// listMyPublicQuestions
// ─────────────────────────────────────────────

export interface ListMyPublicQuestionsInput {
  userId: string;
  page: number;
  limit: number;
}

export const listMyPublicQuestions = async (
  input: ListMyPublicQuestionsInput
): Promise<Paginated<MyQuestionItem>> => {
  const page = normalizePage(input.page);
  const limit = normalizeLimit(input.limit, SEARCH_MAX_LIMIT, SEARCH_DEFAULT_LIMIT);
  const skip = (page - 1) * limit;

  const [rows, total] = await Promise.all([
    prisma.publicQuestion.findMany({
      where: { askerId: input.userId },
      include: { answer: { include: { scholar: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.publicQuestion.count({ where: { askerId: input.userId } }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      askerAlias: r.askerAlias,
      title: r.title,
      body: r.body,
      status: r.status as MyQuestionItem['status'],
      createdAt: r.createdAt.toISOString(),
      answeredAt: r.answeredAt ? r.answeredAt.toISOString() : null,
      answerScholarName: r.answer ? r.answer.scholar.name ?? 'Scholar' : null,
      answerBody: r.answer ? r.answer.body : null,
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
