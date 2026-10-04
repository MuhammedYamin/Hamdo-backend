import express from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';
import {
  startKhatamSchema,
  updateKhatamProgressSchema,
} from '../validators/khatam.validators.js';
import {
  getActiveKhatamHandler,
  startKhatamHandler,
  updateKhatamProgressHandler,
  completeKhatamHandler,
} from '../controllers/khatam.controller.js';

const router = express.Router();

// All khatam endpoints require auth. No requireVerified — this is
// personal progress data, not something visible to other users.
// Consistent with PATCH /api/auth/me which is also requireAuth-only.

router.get('/active', requireAuth, getActiveKhatamHandler);

router.post('/start', requireAuth, validate(startKhatamSchema), startKhatamHandler);

router.patch('/progress', requireAuth, validate(updateKhatamProgressSchema), updateKhatamProgressHandler);

router.post('/complete', requireAuth, completeKhatamHandler);

export default router;
