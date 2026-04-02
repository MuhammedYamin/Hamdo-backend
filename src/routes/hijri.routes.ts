import { Router } from 'express';
import { getCalendar } from '../controllers/hijri.controller.js';

const router = Router();

/**
 * @route   GET /api/calendar/hijri
 * @desc    Fetch month-long Hijri calendar based on UAQ method
 * @access  Public
 * @params  month, year, lat, lng
 */
router.get('/hijri', getCalendar);

export default router;