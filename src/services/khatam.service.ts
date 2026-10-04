import { prisma } from '../lib/prisma.js';

// ─────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────

export class KhatamError extends Error {
  public readonly code:
    | 'KHATAM_ALREADY_ACTIVE'
    | 'KHATAM_NOT_FOUND'
    | 'INVALID_TARGET_JUZ'
    | 'INVALID_TARGET_DAYS'
    | 'INVALID_PROGRESS'
    | 'DB_ERROR';

  constructor(code: KhatamError['code'], message: string) {
    super(message);
    this.name = 'KhatamError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────

/** Only 1, 2, or 3 Qur'ans. 30 juz per Qur'an. */
const VALID_TARGETS = new Set([30, 60, 90]);

/** Qur'an always has 30 juz. currentJuz is position within the CURRENT
 *  cycle (1-30), not the cumulative index. For a 60-juz khatam, being on
 *  "juz 15 of the 2nd khatam" is currentJuz=15. */
const MAX_JUZ = 30;

/** Standard Madani Mushaf has 604 pages. */
const MAX_PAGE = 604;

// ─────────────────────────────────────────────
// API shape
// ─────────────────────────────────────────────

export interface ApiKhatam {
  id: string;
  targetJuz: number;
  targetDays: number;
  startedAt: string;
  completedAt: string | null;
  completedJuz: number;
  currentJuz: number;
  lastPage: number | null;
  createdAt: string;
  updatedAt: string;
}

interface KhatamRow {
  id: string;
  targetJuz: number;
  targetDays: number;
  startedAt: Date;
  completedAt: Date | null;
  completedJuz: number;
  currentJuz: number;
  lastPage: number | null;
  createdAt: Date;
  updatedAt: Date;
}

const toApiKhatam = (row: KhatamRow): ApiKhatam => ({
  id: row.id,
  targetJuz: row.targetJuz,
  targetDays: row.targetDays,
  startedAt: row.startedAt.toISOString(),
  completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  completedJuz: row.completedJuz,
  currentJuz: row.currentJuz,
  lastPage: row.lastPage,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

// ─────────────────────────────────────────────
// getActiveKhatam
// ─────────────────────────────────────────────

export const getActiveKhatam = async (userId: string): Promise<ApiKhatam | null> => {
  const row = await prisma.khatam.findFirst({
    where: { userId, completedAt: null },
    orderBy: { startedAt: 'desc' },
  });
  return row ? toApiKhatam(row) : null;
};

// ─────────────────────────────────────────────
// startKhatam
// ─────────────────────────────────────────────

export interface StartKhatamInput {
  userId: string;
  targetJuz: number;
  targetDays: number;
}

export const startKhatam = async (input: StartKhatamInput): Promise<ApiKhatam> => {
  if (!VALID_TARGETS.has(input.targetJuz)) {
    throw new KhatamError(
      'INVALID_TARGET_JUZ',
      'targetJuz must be one of 30, 60, 90'
    );
  }
  if (!VALID_TARGETS.has(input.targetDays)) {
    throw new KhatamError(
      'INVALID_TARGET_DAYS',
      'targetDays must be one of 30, 60, 90'
    );
  }

  const existing = await prisma.khatam.findFirst({
    where: { userId: input.userId, completedAt: null },
    select: { id: true },
  });
  if (existing) {
    throw new KhatamError(
      'KHATAM_ALREADY_ACTIVE',
      'You already have an active khatam'
    );
  }

  try {
    const created = await prisma.khatam.create({
      data: {
        userId: input.userId,
        targetJuz: input.targetJuz,
        targetDays: input.targetDays,
      },
    });
    return toApiKhatam(created);
  } catch (err) {
    throw new KhatamError(
      'DB_ERROR',
      `Failed to create khatam: ${(err as Error).message}`
    );
  }
};

// ─────────────────────────────────────────────
// updateKhatamProgress
// ─────────────────────────────────────────────

export interface UpdateKhatamProgressInput {
  userId: string;
  completedJuz?: number;
  currentJuz?: number;
  lastPage?: number;
}

/**
 * Patch any subset of progress fields on the active khatam.
 *
 * Bounds:
 *   - completedJuz ∈ [0, targetJuz]  (cumulative across all cycles)
 *   - currentJuz   ∈ [1, 30]         (position within the current cycle)
 *   - lastPage     ∈ [1, 604]        (Madani Mushaf page number)
 */
export const updateKhatamProgress = async (
  input: UpdateKhatamProgressInput
): Promise<ApiKhatam> => {
  const active = await prisma.khatam.findFirst({
    where: { userId: input.userId, completedAt: null },
  });
  if (!active) {
    throw new KhatamError('KHATAM_NOT_FOUND', 'No active khatam');
  }

  const data: Record<string, unknown> = {};

  if (input.completedJuz !== undefined) {
    if (
      !Number.isInteger(input.completedJuz) ||
      input.completedJuz < 0 ||
      input.completedJuz > active.targetJuz
    ) {
      throw new KhatamError(
        'INVALID_PROGRESS',
        `completedJuz must be between 0 and ${active.targetJuz}`
      );
    }
    data['completedJuz'] = input.completedJuz;
  }

  if (input.currentJuz !== undefined) {
    if (
      !Number.isInteger(input.currentJuz) ||
      input.currentJuz < 1 ||
      input.currentJuz > MAX_JUZ
    ) {
      throw new KhatamError(
        'INVALID_PROGRESS',
        `currentJuz must be between 1 and ${MAX_JUZ}`
      );
    }
    data['currentJuz'] = input.currentJuz;
  }

  if (input.lastPage !== undefined) {
    if (
      !Number.isInteger(input.lastPage) ||
      input.lastPage < 1 ||
      input.lastPage > MAX_PAGE
    ) {
      throw new KhatamError(
        'INVALID_PROGRESS',
        `lastPage must be between 1 and ${MAX_PAGE}`
      );
    }
    data['lastPage'] = input.lastPage;
  }

  if (Object.keys(data).length === 0) {
    throw new KhatamError('INVALID_PROGRESS', 'At least one field required');
  }

  const updated = await prisma.khatam.update({
    where: { id: active.id },
    data,
  });
  return toApiKhatam(updated);
};

// ─────────────────────────────────────────────
// completeKhatam
// ─────────────────────────────────────────────

/**
 * Mark the active khatam as completed.
 * Idempotent — repeated calls return the same completed row.
 */
export const completeKhatam = async (userId: string): Promise<ApiKhatam> => {
  const active = await prisma.khatam.findFirst({
    where: { userId, completedAt: null },
  });

  if (!active) {
    const mostRecent = await prisma.khatam.findFirst({
      where: { userId, completedAt: { not: null } },
      orderBy: { completedAt: 'desc' },
    });
    if (mostRecent) {
      return toApiKhatam(mostRecent);
    }
    throw new KhatamError('KHATAM_NOT_FOUND', 'No active khatam to complete');
  }

  const updated = await prisma.khatam.update({
    where: { id: active.id },
    data: { completedAt: new Date() },
  });
  return toApiKhatam(updated);
};
