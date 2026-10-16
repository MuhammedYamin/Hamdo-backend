import {
  QaError,
  SEARCH_MAX_TERMS,
  BODY_MIN_LENGTH,
  BODY_MAX_LENGTH,
} from './errors.js';

// ─────────────────────────────────────────────
// Alias generation
// ─────────────────────────────────────────────

const ALIAS_MAX = 999_999;

export const buildAlias = (): string => {
  const n = Math.floor(Math.random() * ALIAS_MAX) + 1;
  return `Talib #${n.toString().padStart(6, '0')}`;
};

// ─────────────────────────────────────────────
// Input validation
//
// Body is the only user-content field on a question or answer now.
// Title removed — one field, one validation.
// ─────────────────────────────────────────────

const NULL_BYTE_RE = /\u0000/;

export const validateBody = (raw: unknown, label = 'Body'): string => {
  if (typeof raw !== 'string') {
    throw new QaError('INVALID_INPUT', `${label} must be a string`);
  }
  const body = raw.trim();
  if (NULL_BYTE_RE.test(body)) {
    throw new QaError('INVALID_INPUT', `${label} contains invalid characters`);
  }
  if (body.length < BODY_MIN_LENGTH) {
    throw new QaError('INVALID_INPUT', `${label} cannot be empty`);
  }
  if (body.length > BODY_MAX_LENGTH) {
    throw new QaError(
      'INVALID_INPUT',
      `${label} must be ${BODY_MAX_LENGTH} characters or fewer`
    );
  }
  return body;
};

// ─────────────────────────────────────────────
// Pagination normalization
// ─────────────────────────────────────────────

export const normalizePage = (raw: unknown): number => {
  const n = typeof raw === 'number' ? raw : NaN;
  return Number.isInteger(n) && n >= 1 ? n : 1;
};

export const normalizeLimit = (
  raw: unknown,
  max: number,
  fallback: number
): number => {
  const n = typeof raw === 'number' ? raw : NaN;
  if (!Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, max);
};

// ─────────────────────────────────────────────
// Search query builder
// ─────────────────────────────────────────────

export const buildBooleanSearchQuery = (q: string): string | null => {
  const terms = q
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((t) => t.length >= 3)
    .slice(0, SEARCH_MAX_TERMS);

  if (terms.length === 0) return null;
  return terms.map((t) => `+${t}*`).join(' ');
};

// ─────────────────────────────────────────────
// API shapes
// ─────────────────────────────────────────────

export interface ScholarPublicShape {
  id: string;
  name: string;
  avatarUrl: string | null;
  isVerified: true;
}

export interface PublicAnswerShape {
  id: string;
  body: string;
  scholar: ScholarPublicShape;
  createdAt: string;
  updatedAt: string;
}

export interface PublicQuestionSummary {
  id: string;
  askerAlias: string;
  body: string;
  createdAt: string;
  answeredAt: string | null;
  answer: PublicAnswerShape | null;
  isOwnQuestion: boolean;
}

export interface PublicQuestionDetail extends PublicQuestionSummary {
  status: 'OPEN' | 'CLAIMED' | 'ANSWERED' | 'CLOSED';
  closedAt: string | null;
}

export interface ScholarQueueItem {
  id: string;
  askerAlias: string;
  body: string;
  createdAt: string;
  claimedByMe: boolean;
  claimExpiresAt: string | null;
}

export interface MyQuestionItem {
  id: string;
  askerAlias: string;
  body: string;
  status: 'OPEN' | 'CLAIMED' | 'ANSWERED' | 'CLOSED';
  createdAt: string;
  answeredAt: string | null;
  answerScholarName: string | null;
  answerBody: string | null;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface Paginated<T> {
  items: T[];
  pagination: Pagination;
}

// ─────────────────────────────────────────────
// Row → API mappers
// ─────────────────────────────────────────────

export interface AnswerRow {
  id: string;
  body: string;
  createdAt: Date;
  updatedAt: Date;
  scholar: {
    id: string;
    name: string | null;
    avatarUrl: string | null;
    role: string;
    scholarStatus: string;
  };
}

export const toAnswerShape = (row: AnswerRow): PublicAnswerShape => ({
  id: row.id,
  body: row.body,
  scholar: {
    id: row.scholar.id,
    name: row.scholar.name ?? 'Scholar',
    avatarUrl: row.scholar.avatarUrl,
    isVerified: true,
  },
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export interface QuestionRow {
  id: string;
  askerId: string;
  askerAlias: string;
  body: string;
  status: string;
  createdAt: Date;
  answeredAt: Date | null;
  closedAt: Date | null;
  answer: AnswerRow | null;
}

export const toQuestionSummary = (
  row: QuestionRow,
  viewerUserId: string | null
): PublicQuestionSummary => ({
  id: row.id,
  askerAlias: row.askerAlias,
  body: row.body,
  createdAt: row.createdAt.toISOString(),
  answeredAt: row.answeredAt ? row.answeredAt.toISOString() : null,
  answer: row.answer ? toAnswerShape(row.answer) : null,
  isOwnQuestion: viewerUserId !== null && viewerUserId === row.askerId,
});
