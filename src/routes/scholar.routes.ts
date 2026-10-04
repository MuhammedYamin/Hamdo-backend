import express from 'express';
import { requireAuth, optionalAuth } from '../middleware/requireAuth.js';
import { requireVerified } from '../middleware/requireVerified.js';
import { validateQuery } from '../middleware/validate.js';
import { listScholarsSchema } from '../validators/scholar.validators.js';
import {
  listScholarsHandler,
  getScholarHandler,
  followScholarHandler,
  unfollowScholarHandler,
} from '../controllers/scholar.controller.js';

const router = express.Router();

// Public — no auth required
router.get('/', validateQuery(listScholarsSchema), listScholarsHandler);

router.get('/:id', optionalAuth, getScholarHandler);

// Authenticated + verified email required
router.post('/:id/follow', requireAuth, requireVerified, followScholarHandler);
router.delete('/:id/follow', requireAuth, requireVerified, unfollowScholarHandler);

export default router;
