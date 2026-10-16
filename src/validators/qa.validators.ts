import { z } from 'zod';

// ─────────────────────────────────────────────
// Body schemas
//
// Title removed — one body field per question and answer. The frontend
// renders the first ~150 chars of `body` as the card headline with
// ellipsis. That's a display concern, not an API concern.
// ─────────────────────────────────────────────

export const createQuestionSchema = z.object({
  body: z
    .string('Question must be a string')
    .trim()
    .min(1, 'Question cannot be empty')
    .max(15000, 'Question must be 15000 characters or fewer'),
});
export type CreateQuestionBody = z.infer<typeof createQuestionSchema>;

export const submitAnswerSchema = z.object({
  body: z
    .string('Answer must be a string')
    .trim()
    .min(1, 'Answer cannot be empty')
    .max(15000, 'Answer must be 15000 characters or fewer'),
});
export type SubmitAnswerBody = z.infer<typeof submitAnswerSchema>;

export const reportSchema = z.object({
  targetType: z.enum(['PUBLIC_QUESTION', 'PUBLIC_ANSWER', 'PRIVATE_MESSAGE'], {
    message: 'Invalid target type',
  }),
  targetId: z
    .string('Target id must be a string')
    .min(1, 'Target id is required')
    .max(64, 'Target id is too long'),
  reason: z.enum(['SPAM', 'ABUSE', 'OFF_TOPIC', 'PII', 'OTHER'], {
    message: 'Invalid report reason',
  }),
  notes: z
    .string()
    .trim()
    .max(2000, 'Notes must be 2000 characters or fewer')
    .optional(),
});
export type ReportBody = z.infer<typeof reportSchema>;

// ─────────────────────────────────────────────
// Query schemas
// ─────────────────────────────────────────────

const pageField = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined) return 1;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isInteger(n) || n < 1) {
      ctx.addIssue({ code: 'custom', message: 'page must be a positive integer' });
      return z.NEVER;
    }
    return n;
  });

const limitField = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined) return 20;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 50) {
      ctx.addIssue({ code: 'custom', message: 'limit must be between 1 and 50' });
      return z.NEVER;
    }
    return n;
  });

export const paginationSchema = z.object({
  page: pageField,
  limit: limitField,
});
export type PaginationQuery = z.infer<typeof paginationSchema>;

export const searchQuerySchema = z.object({
  q: z
    .string('Search query must be a string')
    .trim()
    .min(1, 'Search query is required')
    .max(200, 'Search query must be 200 characters or fewer'),
  page: pageField,
  limit: limitField,
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;
