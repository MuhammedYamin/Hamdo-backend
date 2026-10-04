import { z } from 'zod';

// ─────────────────────────────────────────────
// POST /api/khatam/start
// Only 30/60/90 accepted — matches the "X khatams" UI.
// ─────────────────────────────────────────────

const targetJuzField = z.union([z.literal(30), z.literal(60), z.literal(90)], {
  message: 'targetJuz must be 30, 60, or 90',
});

const targetDaysField = z.union([z.literal(30), z.literal(60), z.literal(90)], {
  message: 'targetDays must be 30, 60, or 90',
});

export const startKhatamSchema = z.object({
  targetJuz: targetJuzField,
  targetDays: targetDaysField,
});

export type StartKhatamBody = z.infer<typeof startKhatamSchema>;

// ─────────────────────────────────────────────
// PATCH /api/khatam/progress
//
// All fields optional. Bounds are enforced server-side in the service
// (they depend on the khatam's own targetJuz). Zod only guards type
// and gross range so garbage never reaches the DB layer.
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
    completedJuz: optionalInt(0, 90, 'completedJuz'),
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
