import type { Request, Response, NextFunction } from 'express';
import {
  createPublicQuestion,
  claimPublicQuestion,
  heartbeatClaim,
  submitPublicAnswer,
  closePublicQuestion,
  deletePublicQuestion,
  getPublicQuestionById,
  listPublicFeed,
  searchPublicQuestions,
  listMyPublicQuestions,
  listScholarQueue,
  reportContent,
  QaError,
} from '../services/qa/index.js';
import type {
  CreateQuestionBody,
  SubmitAnswerBody,
  ReportBody,
  PaginationQuery,
  SearchQuery,
} from '../validators/qa.validators.js';

// ─────────────────────────────────────────────
// Error mapping
// ─────────────────────────────────────────────

interface ErrorMapping {
  status: number;
  code: string;
  message: string;
}

const ERROR_MAP: Record<QaError['code'], ErrorMapping> = {
  QUESTION_NOT_FOUND:          { status: 404, code: 'QUESTION_NOT_FOUND',          message: 'Question not found' },
  QUESTION_NOT_OPEN:           { status: 409, code: 'QUESTION_NOT_OPEN',           message: 'Question is no longer available' },
  QUESTION_ALREADY_CLAIMED:    { status: 409, code: 'QUESTION_ALREADY_CLAIMED',    message: 'Question already claimed' },
  QUESTION_NOT_CLAIMED_BY_YOU: { status: 403, code: 'QUESTION_NOT_CLAIMED_BY_YOU', message: 'You do not hold the claim on this question' },
  CLAIM_EXPIRED:               { status: 410, code: 'CLAIM_EXPIRED',               message: 'Your claim has expired' },
  ALREADY_ANSWERED:            { status: 409, code: 'ALREADY_ANSWERED',            message: 'This question already has an answer' },
  CANNOT_DELETE_ANSWERED:      { status: 409, code: 'CANNOT_DELETE_ANSWERED',      message: 'Answered questions cannot be deleted' },
  NOT_YOUR_QUESTION:           { status: 403, code: 'NOT_YOUR_QUESTION',           message: 'This is not your question' },
  CANNOT_ANSWER_OWN_QUESTION:  { status: 400, code: 'CANNOT_ANSWER_OWN_QUESTION',  message: 'You cannot answer your own question' },
  CANNOT_CLAIM_OWN_QUESTION:   { status: 400, code: 'CANNOT_CLAIM_OWN_QUESTION',   message: 'You cannot claim your own question' },
  CANNOT_REPORT_OWN_CONTENT:   { status: 400, code: 'CANNOT_REPORT_OWN_CONTENT',   message: 'You cannot report your own content' },
  INVALID_INPUT:               { status: 400, code: 'INVALID_INPUT',               message: 'Invalid input' },
  RATE_LIMITED:                { status: 429, code: 'RATE_LIMITED',                message: 'Too many requests' },
  DB_ERROR:                    { status: 500, code: 'INTERNAL_ERROR',              message: 'Internal server error' },
};

const respondQaError = (err: unknown, res: Response): boolean => {
  if (!(err instanceof QaError)) return false;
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

export const createQuestionHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const body = req.body as CreateQuestionBody;
    const result = await createPublicQuestion({
      askerId: userId,
      body: body.body,
    });
    res.status(201).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const listFeedHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const query = res.locals['query'] as PaginationQuery;
    const result = await listPublicFeed({
      page: query.page,
      limit: query.limit,
      viewerUserId: req.user?.sub ?? null,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const searchHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const query = res.locals['query'] as SearchQuery;
    const result = await searchPublicQuestions({
      q: query.q,
      page: query.page,
      limit: query.limit,
      viewerUserId: req.user?.sub ?? null,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const getQuestionHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = String(req.params.id);
    const viewerUserId = req.user?.sub ?? null;
    const result = await getPublicQuestionById(id, viewerUserId);
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const claimQuestionHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const id = String(req.params.id);
    const result = await claimPublicQuestion({ questionId: id, scholarId: userId });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const heartbeatHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const id = String(req.params.id);
    const result = await heartbeatClaim({ questionId: id, scholarId: userId });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const submitAnswerHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const id = String(req.params.id);
    const body = req.body as SubmitAnswerBody;
    const result = await submitPublicAnswer({
      questionId: id,
      scholarId: userId,
      body: body.body,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const closeQuestionHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const id = String(req.params.id);
    await closePublicQuestion({ questionId: id, userId });
    res.status(200).json({ data: { success: true } });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const deleteQuestionHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const id = String(req.params.id);
    await deletePublicQuestion({ questionId: id, userId });
    res.status(200).json({ data: { success: true } });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const listMyQuestionsHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const query = res.locals['query'] as PaginationQuery;
    const result = await listMyPublicQuestions({
      userId,
      page: query.page,
      limit: query.limit,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const scholarQueueHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const query = res.locals['query'] as PaginationQuery;
    const result = await listScholarQueue({
      scholarId: userId,
      page: query.page,
      limit: query.limit,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};

export const reportHandler = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const body = req.body as ReportBody;
    await reportContent({
      reporterId: userId,
      targetType: body.targetType,
      targetId: body.targetId,
      reason: body.reason,
      notes: body.notes,
    });
    res.status(201).json({ data: { success: true } });
  } catch (err) {
    if (respondQaError(err, res)) return;
    next(err);
  }
};
