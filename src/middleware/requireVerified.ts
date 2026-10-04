import type { Request, Response, NextFunction } from 'express';

/**
 * Email verification gate. Must run after requireAuth.
 * Blocks unverified users from gated actions (like, bookmark, post, etc.).
 */
export const requireVerified = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized', code: 'MISSING_TOKEN' });
    return;
  }

  if (req.user.emailVerified !== true) {
    res.status(403).json({ error: 'Forbidden', code: 'EMAIL_NOT_VERIFIED' });
    return;
  }

  next();
};
