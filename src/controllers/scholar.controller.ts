import type { Request, Response, NextFunction } from 'express';
import {
  listScholars,
  getScholarById,
  followScholar,
  unfollowScholar,
  ScholarError,
} from '../services/scholar.service.js';
import type { ListScholarsQuery } from '../validators/scholar.validators.js';

// ─────────────────────────────────────────────
// Error mapping
// ─────────────────────────────────────────────

interface ErrorMapping {
  status: number;
  code: string;
  message: string;
}

const ERROR_MAP: Record<ScholarError['code'], ErrorMapping> = {
  SCHOLAR_NOT_FOUND: { status: 404, code: 'SCHOLAR_NOT_FOUND', message: 'Scholar not found' },
  CANNOT_FOLLOW_SELF: { status: 400, code: 'CANNOT_FOLLOW_SELF', message: 'You cannot follow yourself' },
  ALREADY_FOLLOWING: { status: 409, code: 'ALREADY_FOLLOWING', message: 'Already following this scholar' },
  NOT_FOLLOWING: { status: 409, code: 'NOT_FOLLOWING', message: 'Not following this scholar' },
  DB_ERROR: { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' },
};

const respondScholarError = (err: unknown, res: Response): boolean => {
  if (!(err instanceof ScholarError)) return false;
  const m = ERROR_MAP[err.code];
  res.status(m.status).json({ error: m.message, code: m.code });
  return true;
};

// ─────────────────────────────────────────────
// Handlers
// ─────────────────────────────────────────────

export const listScholarsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // req.query was already validated by validateQuery middleware.
    const q = res.locals['query'] as ListScholarsQuery;
    const result = await listScholars({
      page: q.page,
      limit: q.limit,
      q: q.q,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondScholarError(err, res)) return;
    next(err);
  }
};

export const getScholarHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = String(req.params.id);
    const viewerUserId = req.user?.sub ?? null;
    const profile = await getScholarById(id, viewerUserId);
    res.status(200).json({ data: profile });
  } catch (err) {
    if (respondScholarError(err, res)) return;
    next(err);
  }
};

export const followScholarHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized', code: 'MISSING_TOKEN' });
      return;
    }
    const id = String(req.params.id);
    const result = await followScholar(req.user.sub, id);
    res.status(200).json({ data: { isFollowing: true, followerCount: result.followerCount } });
  } catch (err) {
    if (respondScholarError(err, res)) return;
    next(err);
  }
};

export const unfollowScholarHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized', code: 'MISSING_TOKEN' });
      return;
    }
    const id = String(req.params.id);
    const result = await unfollowScholar(req.user.sub, id);
    res.status(200).json({ data: { isFollowing: false, followerCount: result.followerCount } });
  } catch (err) {
    if (respondScholarError(err, res)) return;
    next(err);
  }
};
