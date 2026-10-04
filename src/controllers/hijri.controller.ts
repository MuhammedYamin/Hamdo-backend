import type { Request, Response } from 'express';
import { getCalendarService } from '../services/hijri.service.js';

export const getCalendar = async (req: Request, res: Response): Promise<void> => {
  const { month, year, lat, lng } = req.query;

  if (!month || !year || !lat || !lng) {
    res.status(400).json({
      error: 'Missing required parameters (month, year, lat, lng)',
      code: 'MISSING_PARAMS',
    });
    return;
  }

  // Basic range validation — reject obvious garbage before hitting AlAdhan.
  const m = Number(month);
  const y = Number(year);
  if (!Number.isInteger(m) || m < 1 || m > 12) {
    res.status(400).json({ error: 'month must be 1-12', code: 'INVALID_MONTH' });
    return;
  }
  if (!Number.isInteger(y) || y < 1900 || y > 2200) {
    res.status(400).json({ error: 'year must be 1900-2200', code: 'INVALID_YEAR' });
    return;
  }

  try {
    const data = await getCalendarService({
      month: String(m),
      year: String(y),
      lat: String(lat),
      lng: String(lng),
    });
    res.json({ data });
  } catch (err) {
    if (err instanceof Error && err.message === 'UPSTREAM_UNAVAILABLE') {
      res.status(503).json({
        error: 'Calendar service temporarily unavailable',
        code: 'UPSTREAM_UNAVAILABLE',
      });
      return;
    }
    console.error('[hijri.controller] unexpected error:', err);
    res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
  }
};
