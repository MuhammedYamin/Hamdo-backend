import express from 'express';
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import redisClient from '../config/redis.js';
import { requireAuth, optionalAuth } from '../middleware/requireAuth.js';
import { requireVerified } from '../middleware/requireVerified.js';
import { requireRole } from '../middleware/requireRole.js';
import { validate, validateQuery } from '../middleware/validate.js';
import {
  createQuestionSchema,
  submitAnswerSchema,
  reportSchema,
  paginationSchema,
  searchQuerySchema,
} from '../validators/qa.validators.js';
import * as ctrl from '../controllers/qa.controller.js';

const router = express.Router();

const makeLimiter = (windowMs: number, max: number, prefix: string) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    store: new RedisStore({
      sendCommand: (...args: string[]) =>
        redisClient.sendCommand(args as string[]) as Promise<any>,
      prefix: `rl:qa:${prefix}:`,
    }),
    message: { error: 'Too many requests', code: 'RATE_LIMITED' },
  });

const createQuestionLimiter = makeLimiter(60 * 60 * 1000, 10, 'create');
const reportLimiter = makeLimiter(60 * 60 * 1000, 10, 'report');
// Heartbeat fires every 5 min per open composer, so the ceiling is
// generous. This caps scripted abuse from a single IP.
const heartbeatLimiter = makeLimiter(15 * 60 * 1000, 60, 'heartbeat');

// ─────────────────────────────────────────────
// Public
// ─────────────────────────────────────────────

router.get(
  '/questions',
  optionalAuth,
  validateQuery(paginationSchema),
  ctrl.listFeedHandler
);

// Must come before /questions/:id
router.get(
  '/questions/search',
  optionalAuth,
  validateQuery(searchQuerySchema),
  ctrl.searchHandler
);

router.get(
  '/questions/:id',
  optionalAuth,
  ctrl.getQuestionHandler
);

// ─────────────────────────────────────────────
// Authenticated (verified email required to write)
// ─────────────────────────────────────────────

router.post(
  '/questions',
  requireAuth,
  requireVerified,
  createQuestionLimiter,
  validate(createQuestionSchema),
  ctrl.createQuestionHandler
);

router.post(
  '/questions/:id/close',
  requireAuth,
  ctrl.closeQuestionHandler
);

router.delete(
  '/questions/:id',
  requireAuth,
  ctrl.deleteQuestionHandler
);

// ─────────────────────────────────────────────
// Scholar (auth + verified + SCHOLAR)
// ─────────────────────────────────────────────

router.post(
  '/questions/:id/claim',
  requireAuth,
  requireVerified,
  requireRole('SCHOLAR'),
  ctrl.claimQuestionHandler
);

router.post(
  '/questions/:id/heartbeat',
  requireAuth,
  requireVerified,
  requireRole('SCHOLAR'),
  heartbeatLimiter,
  ctrl.heartbeatHandler
);

router.post(
  '/questions/:id/answer',
  requireAuth,
  requireVerified,
  requireRole('SCHOLAR'),
  validate(submitAnswerSchema),
  ctrl.submitAnswerHandler
);

router.get(
  '/scholar/queue',
  requireAuth,
  requireVerified,
  requireRole('SCHOLAR'),
  validateQuery(paginationSchema),
  ctrl.scholarQueueHandler
);

// ─────────────────────────────────────────────
// Mine + reports
// ─────────────────────────────────────────────

router.get(
  '/my-questions',
  requireAuth,
  validateQuery(paginationSchema),
  ctrl.listMyQuestionsHandler
);

router.post(
  '/reports',
  requireAuth,
  requireVerified,
  reportLimiter,
  validate(reportSchema),
  ctrl.reportHandler
);

export default router;
