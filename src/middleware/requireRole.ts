import type { Request, Response, NextFunction } from 'express';
import type { TokenRole } from '../utils/jwt.js';

/**
 * Role gate. Must run after requireAuth.
 * Usage: router.post('/articles', requireAuth, requireRole('SCHOLAR'), handler)
 */
export const requireRole = (...allowed: TokenRole[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized', code: 'MISSING_TOKEN' });
      return;
    }

    if (!allowed.includes(req.user.role)) {
      res.status(403).json({ error: 'Forbidden', code: 'INSUFFICIENT_ROLE' });
      return;
    }

    next();
  };
};
