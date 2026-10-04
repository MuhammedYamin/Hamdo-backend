import type { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, JwtError } from '../utils/jwt.js';

// Header parsing

const BEARER_RE = /^Bearer\s+(\S+)$/i;

// ─────────────────────────────────────────────
// Middleware
// ─────────────────────────────────────────────
export const requireAuth = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const header = req.headers.authorization;

  // Missing header entirely.
  if (typeof header !== 'string' || header.length === 0) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="hamdoo"');
    res.status(401).json({ error: 'Unauthorized', code: 'MISSING_TOKEN' });
    return;
  }

  // Header present but not a well-formed Bearer token.
  const match = BEARER_RE.exec(header);
  const token = match?.[1];
  if (!token) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="hamdoo"');
    res.status(401).json({ error: 'Unauthorized', code: 'MALFORMED_HEADER' });
    return;
  }

  // Verify. verifyAccessToken throws JwtError with a specific code.
  try {
    req.user = verifyAccessToken(token);
    next();
  } catch (err) {
    if (err instanceof JwtError) {
      if (err.code === 'CONFIG') {
        res.status(500).json({ error: 'Internal server error' });
        return;
      }

      res.setHeader('WWW-Authenticate', 'Bearer realm="hamdoo"');
      if (err.code === 'EXPIRED') {
        res.status(401).json({ error: 'Unauthorized', code: 'TOKEN_EXPIRED' });
        return;
      }
      // "refresh token sent as access" — both mean "start over".
      res.status(401).json({ error: 'Unauthorized', code: 'INVALID_TOKEN' });
      return;
    }
    console.error('[requireAuth] unexpected verification error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

/**
 * Optional auth. Runs requireAuth if an Authorization header is
 * present; otherwise passes through with req.user undefined.
 * Use on public endpoints that render differently for logged-in users
 * (e.g. "follow" button state on scholar profiles).
 */
export const optionalAuth = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || header.length === 0) {
    next();
    return;
  }
  requireAuth(req, res, next);
};
