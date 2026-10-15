import {
  QaError,
  SEARCH_MAX_TERMS,
  SEARCH_DEFAULT_LIMIT,
  TITLE_MIN_LENGTH,
  TITLE_MAX_LENGTH,
  BODY_MIN_LENGTH,
  BODY_MAX_LENGTH,
} from './errors.js';

// ... validation helpers above ...

// (buildAlias stays as-is)

// (buildBooleanSearchQuery stays as-is)

// (API shapes stay as-is)

// (mappers stay as-is)

// ─────────────────────────────────────────────
// Input validation
//
// We validate in the service layer (not only at the HTTP layer) so
// direct callers — future admin tools, tests, batch jobs — cannot
// bypass the guards. Defense in depth.
//
// Rules:
//   - Trim leading/trailing whitespace before length checks.
//   - Reject strings containing null bytes (\u0000) — MariaDB cannot
//     store them in TEXT columns and would throw an opaque driver
//     error the caller cannot interpret.
//   - Reject anything outside the min/max length.
// ─────────────────────────────────────────────

const NULL_BYTE_RE = /\u0000/;

export const validateTitle = (raw: unknown): string => {
  if (typeof raw !== 'string') {
    throw new QaError('INVALID_INPUT', 'Title must be a string');
  }
  const title = raw.trim();
  if (NULL_BYTE_RE.test(title)) {
    throw new QaError('INVALID_INPUT', 'Title contains invalid characters');
  }
  if (title.length < TITLE_MIN_LENGTH) {
    throw new QaError('INVALID_INPUT', 'Title cannot be empty');
  }
  if (title.length > TITLE_MAX_LENGTH) {
    throw new QaError(
      'INVALID_INPUT',
      `Title must be ${TITLE_MAX_LENGTH} characters or fewer`
    );
  }
  return title;
};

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
//
// A caller passing NaN, Infinity, a float, or a negative number must
// not slip through. `Math.max(1, NaN)` returns NaN — which then becomes
// `skip: NaN` in Prisma and errors or returns everything.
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
// Alias generation
//
// Globally unique per question. Enforced by @unique in the DB and a
// retry loop in the caller on rare collision. Range: 6 digits.
// Backend knows who asked (askerId); only the public label is
// uncorrelatable.
// ─────────────────────────────────────────────

export const buildAlias = (): string => {
  const n = Math.floor(Math.random() * 999_999) + 1;
  return `Talib #${n.toString().padStart(6, '0')}`;
};

// ─────────────────────────────────────────────
// Search query builder
//
// BOOLEAN MODE (not NATURAL LANGUAGE MODE) — natural mode silently
// drops words present in >50% of rows, which is a nightmare on small
// datasets. Boolean mode has no such threshold.
//
// Sanitization: lowercase → strip non-letter/non-digit → drop short
// tokens → cap at SEARCH_MAX_TERMS → prefix wildcard every term →
// join with AND (+).
//
// Returns null if no usable terms — caller treats as empty result.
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
  title: string;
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
  title: string;
  body: string;
  createdAt: string;
  claimedByMe: boolean;
  claimExpiresAt: string | null;
}

export interface MyQuestionItem {
  id: string;
  askerAlias: string;
  title: string;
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
  title: string;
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
  title: row.title,
  body: row.body,
  createdAt: row.createdAt.toISOString(),
  answeredAt: row.answeredAt ? row.answeredAt.toISOString() : null,
  answer: row.answer ? toAnswerShape(row.answer) : null,
  // Computed server-side against the auth'd viewer. Only the caller's
  // own token can make this true.
  isOwnQuestion: viewerUserId !== null && viewerUserId === row.askerId,
});
