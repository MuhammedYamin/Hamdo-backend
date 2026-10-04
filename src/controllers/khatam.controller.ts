import type { Request, Response, NextFunction } from 'express';
import {
  getActiveKhatam,
  startKhatam,
  updateKhatamProgress,
  completeKhatam,
  KhatamError,
} from '../services/khatam.service.js';
import type {
  StartKhatamBody,
  UpdateKhatamProgressBody,
} from '../validators/khatam.validators.js';

// ─────────────────────────────────────────────
// Error mapping
// ─────────────────────────────────────────────

interface ErrorMapping {
  status: number;
  code: string;
  message: string;
}

const ERROR_MAP: Record<KhatamError['code'], ErrorMapping> = {
  KHATAM_ALREADY_ACTIVE: { status: 409, code: 'KHATAM_ALREADY_ACTIVE', message: 'You already have an active khatam' },
  KHATAM_NOT_FOUND:      { status: 404, code: 'KHATAM_NOT_FOUND',      message: 'No active khatam' },
  INVALID_TARGET_JUZ:    { status: 400, code: 'INVALID_TARGET_JUZ',    message: 'targetJuz must be 30, 60, or 90' },
  INVALID_TARGET_DAYS:   { status: 400, code: 'INVALID_TARGET_DAYS',   message: 'targetDays must be 30, 60, or 90' },
  INVALID_PROGRESS:      { status: 400, code: 'INVALID_PROGRESS',      message: 'Invalid progress value' },
  DB_ERROR:              { status: 500, code: 'INTERNAL_ERROR',        message: 'Internal server error' },
};

const respondKhatamError = (err: unknown, res: Response): boolean => {
  if (!(err instanceof KhatamError)) return false;
  const m = ERROR_MAP[err.code];
  res.status(m.status).json({ error: m.message, code: m.code });
  return true;
};

const requireUser = (req: Request, res: Response): string | null => {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized', code: 'MISSING_TOKEN' });
    return null;
  }
  return req.user.sub;
};

// ─────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────

export const getActiveKhatamHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const result = await getActiveKhatam(userId);
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondKhatamError(err, res)) return;
    next(err);
  }
};

export const startKhatamHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const body = req.body as StartKhatamBody;
    const result = await startKhatam({
      userId,
      targetJuz: body.targetJuz,
      targetDays: body.targetDays,
    });
    res.status(201).json({ data: result });
  } catch (err) {
    if (respondKhatamError(err, res)) return;
    next(err);
  }
};

export const updateKhatamProgressHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const body = req.body as UpdateKhatamProgressBody;
    const result = await updateKhatamProgress({
      userId,
      ...(body.completedJuz !== undefined ? { completedJuz: body.completedJuz } : {}),
      ...(body.currentJuz !== undefined ? { currentJuz: body.currentJuz } : {}),
      ...(body.lastPage !== undefined ? { lastPage: body.lastPage } : {}),
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondKhatamError(err, res)) return;
    next(err);
  }
};

export const completeKhatamHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const result = await completeKhatam(userId);
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondKhatamError(err, res)) return;
    next(err);
  }
};
