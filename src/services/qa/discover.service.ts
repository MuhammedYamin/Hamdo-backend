import { prisma } from '../../lib/prisma.js';
import {
  QaError,
  SEARCH_MIN_LENGTH,
  SEARCH_MAX_LIMIT,
  SEARCH_DEFAULT_LIMIT,
} from './errors.js';
import {
  buildBooleanSearchQuery,
  normalizePage,
  normalizeLimit,
  toQuestionSummary,
  type PublicQuestionSummary,
  type Paginated,
  type QuestionRow,
} from './shared.js';

// ─────────────────────────────────────────────
// listPublicFeed
// ─────────────────────────────────────────────

export interface ListPublicFeedInput {
  page: number;
  limit: number;
  viewerUserId: string | null;
}

export const listPublicFeed = async (
  input: ListPublicFeedInput
): Promise<Paginated<PublicQuestionSummary>> => {
  const page = normalizePage(input.page);
  const limit = normalizeLimit(input.limit, SEARCH_MAX_LIMIT, SEARCH_DEFAULT_LIMIT);
  const skip = (page - 1) * limit;

  const where = { status: 'ANSWERED' as const };

  const [rows, total] = await Promise.all([
    prisma.publicQuestion.findMany({
      where,
      include: { answer: { include: { scholar: true } } },
      orderBy: [{ answeredAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.publicQuestion.count({ where }),
  ]);

  return {
    items: rows.map((r) => toQuestionSummary(r as QuestionRow, input.viewerUserId)),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasMore: page * limit < total,
    },
  };
};

// ─────────────────────────────────────────────
// searchPublicQuestions
//
// Searches question body AND answer body. A user searching a topic
// should find the question even if the term only appears in the answer.
// Relevance = higher of the two MATCH scores.
// ─────────────────────────────────────────────

export interface SearchPublicQuestionsInput {
  q: string;
  page: number;
  limit: number;
  viewerUserId: string | null;
}

const emptyResult = (limit: number): Paginated<PublicQuestionSummary> => ({
  items: [],
  pagination: { page: 1, limit, total: 0, totalPages: 0, hasMore: false },
});

export const searchPublicQuestions = async (
  input: SearchPublicQuestionsInput
): Promise<Paginated<PublicQuestionSummary>> => {
  const limit = normalizeLimit(input.limit, SEARCH_MAX_LIMIT, SEARCH_DEFAULT_LIMIT);

  if (input.q.length < SEARCH_MIN_LENGTH) {
    return emptyResult(limit);
  }

  const booleanQuery = buildBooleanSearchQuery(input.q);
  if (!booleanQuery) {
    return emptyResult(limit);
  }

  const page = normalizePage(input.page);
  const offset = (page - 1) * limit;

  const matchingRows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT pq.id
    FROM public_questions pq
    LEFT JOIN public_answers pa ON pa.questionId = pq.id
    WHERE pq.status = 'ANSWERED'
      AND (
        MATCH(pq.body) AGAINST (${booleanQuery} IN BOOLEAN MODE)
        OR MATCH(pa.body) AGAINST (${booleanQuery} IN BOOLEAN MODE)
      )
    ORDER BY GREATEST(
        MATCH(pq.body) AGAINST (${booleanQuery} IN BOOLEAN MODE),
        COALESCE(MATCH(pa.body) AGAINST (${booleanQuery} IN BOOLEAN MODE), 0)
      ) DESC,
      pq.answeredAt DESC,
      pq.id DESC
    LIMIT ${limit} OFFSET ${offset}
  `;

  const countResult = await prisma.$queryRaw<Array<{ total: bigint }>>`
    SELECT COUNT(DISTINCT pq.id) AS total
    FROM public_questions pq
    LEFT JOIN public_answers pa ON pa.questionId = pq.id
    WHERE pq.status = 'ANSWERED'
      AND (
        MATCH(pq.body) AGAINST (${booleanQuery} IN BOOLEAN MODE)
        OR MATCH(pa.body) AGAINST (${booleanQuery} IN BOOLEAN MODE)
      )
  `;

  const total = Number(countResult[0]?.total ?? 0);
  const ids = matchingRows.map((r) => r.id);

  if (ids.length === 0) {
    return {
      items: [],
      pagination: { page, limit, total: 0, totalPages: 0, hasMore: false },
    };
  }

  const rows = await prisma.publicQuestion.findMany({
    where: { id: { in: ids } },
    include: { answer: { include: { scholar: true } } },
  });

  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = ids
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => r !== undefined);

  return {
    items: ordered.map((r) => toQuestionSummary(r as QuestionRow, input.viewerUserId)),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasMore: page * limit < total,
    },
  };
};

export { QaError };
