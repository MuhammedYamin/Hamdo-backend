import { z } from 'zod';

// ─────────────────────────────────────────────
// POST /api/khatam/start
//
// A khatam is exactly one Qur'an (30 juz). Multiple Qur'ans means
// multiple khatams, tracked one at a time. targetJuz is therefore
// fixed on the server and not accepted from the client.
//
// targetDays is user-chosen: 1 to 3650 (10 years). No other constraint.
// Integer only.
// ─────────────────────────────────────────────

const targetDaysField = z
  .number('targetDays must be a number')
  .int('targetDays must be an integer')
  .min(1, 'targetDays must be at least 1')
  .max(3650, 'targetDays must be at most 3650');

export const startKhatamSchema = z.object({
  targetDays: targetDaysField,
});

export type StartKhatamBody = z.infer<typeof startKhatamSchema>;

// ─────────────────────────────────────────────
// PATCH /api/khatam/progress
//
// Bounds are enforced server-side in the service against the khatam's
// own limits. Zod only guards type and absolute range.
// ─────────────────────────────────────────────

const optionalInt = (min: number, max: number, label: string) =>
  z
    .number(label)
    .int(`${label} must be an integer`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} must be at most ${max}`)
    .optional();

export const updateKhatamProgressSchema = z
  .object({
    completedJuz: optionalInt(0, 30, 'completedJuz'),
    currentJuz: optionalInt(1, 30, 'currentJuz'),
    lastPage: optionalInt(1, 604, 'lastPage'),
  })
  .refine(
    (v) =>
      v.completedJuz !== undefined ||
      v.currentJuz !== undefined ||
      v.lastPage !== undefined,
    'At least one of completedJuz, currentJuz, lastPage is required'
  );

export type UpdateKhatamProgressBody = z.infer<typeof updateKhatamProgressSchema>;
