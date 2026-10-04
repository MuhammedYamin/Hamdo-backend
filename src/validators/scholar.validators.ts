import { z } from 'zod';

// ─────────────────────────────────────────────
// GET /api/scholars — query params
//
// Query strings arrive as strings. We coerce to numbers and cap limit
// so a caller cannot request 10000 scholars in one hit.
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

const queryField = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v) => {
    if (v === undefined || v === null) return undefined;
    const t = v.trim();
    return t === '' ? undefined : t;
  })
  .refine(
    (v) => v === undefined || v.length <= 100,
    'Search query must be 100 characters or fewer'
  )
  .refine(
    (v) => v === undefined || !/[\u0000-\u001f\u007f]/.test(v),
    'Search query contains invalid characters'
  );

export const listScholarsSchema = z.object({
  page: pageField,
  limit: limitField,
  q: queryField,
});

export type ListScholarsQuery = z.infer<typeof listScholarsSchema>;

// ─────────────────────────────────────────────
// Path param: scholar id
// ─────────────────────────────────────────────

export const scholarIdParamSchema = z.object({
  id: z
    .string()
    .min(1, 'Scholar id is required')
    .max(64, 'Scholar id is too long')
    .regex(/^[a-z0-9]+$/i, 'Invalid scholar id'),
});
