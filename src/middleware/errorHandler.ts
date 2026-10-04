import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { JwtError } from '../utils/jwt.js';
import { EmailError } from '../services/email/types.js';
import { PasswordError } from '../utils/password.js';
import { TokenError } from '../utils/tokens.js';

/**
 * Centralized Express error handler.
 */
export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  // Server-side log. Full detail for us; nothing leaks to the client.
  const name = err instanceof Error ? err.name : 'UnknownError';
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : undefined;
  console.error(`[error] ${name}: ${message}`);
  if (stack) console.error(stack);

  // If the response was already started (streaming, etc.), we cannot
  // safely write a new body — delegate to Express's default handler.
  if (res.headersSent) {
    return;
  }

  // ─── Body parser errors (malformed JSON) ─────────────────────
  // express.json() throws a SyntaxError with `status: 400` and
  // `type: 'entity.parse.failed'` when the body is not valid JSON.
  if (
    err instanceof SyntaxError &&
    typeof err === 'object' &&
    err !== null &&
    (err as { type?: string }).type === 'entity.parse.failed'
  ) {
    res.status(400).json({ error: 'Invalid JSON body', code: 'INVALID_JSON' });
    return;
  }

  // ─── Validation ──────────────────────────────────────────────
  // validate() handles this inline, but a handler calling .parse()
  // directly could throw ZodError. Handle defensively.
  if (err instanceof ZodError) {
    const issues = err.issues.map((i) => ({
      path: i.path.map(String).join('.'),
      message: i.message,
    }));
    res.status(400).json({
      error: 'Validation failed',
      code: 'VALIDATION_ERROR',
      issues,
    });
    return;
  }

  // ─── Auth ────────────────────────────────────────────────────
  // requireAuth handles JWT failures inline; this catches cases where
  // a service throws after a token has already been validated.
  if (err instanceof JwtError) {
    if (err.code === 'CONFIG') {
      res.status(500).json({ error: 'Internal server error' });
      return;
    }
    if (err.code === 'EXPIRED') {
      res.status(401).json({ error: 'Unauthorized', code: 'TOKEN_EXPIRED' });
      return;
    }
    res.status(401).json({ error: 'Unauthorized', code: 'INVALID_TOKEN' });
    return;
  }

  // ─── Password ────────────────────────────────────────────────
  if (err instanceof PasswordError) {
    res.status(400).json({ error: 'Invalid request', code: 'INVALID_PASSWORD' });
    return;
  }

  // ─── Token generation ────────────────────────────────────────
  // RANDOM_FAILED is a server-side CSPRNG failure. Generic 500.
  if (err instanceof TokenError) {
    res.status(500).json({ error: 'Internal server error' });
    return;
  }

  // ─── Email ───────────────────────────────────────────────────
  // Never expose provider names or SMTP replies to the client.
  // Callers that need graceful degradation should catch EmailError
  // before it reaches here.
  if (err instanceof EmailError) {
    res.status(500).json({ error: 'Internal server error' });
    return;
  }

  // ─── Prisma known errors ────────────────────────────────────
  // Match by code string, not instanceof — safer across Prisma
  // versions and the MariaDB adapter.
  const prismaCode =
    err !== null && typeof err === 'object' && 'code' in err
      ? (err as { code?: unknown }).code
      : undefined;
  if (typeof prismaCode === 'string') {
    if (prismaCode === 'P2002') {
      // Unique constraint violation (email, slug, googleId, etc.)
      res.status(409).json({ error: 'Conflict', code: 'DUPLICATE_ENTRY' });
      return;
    }
    if (prismaCode === 'P2025') {
      // Record not found on update/delete
      res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
      return;
    }
  }

  // ─── Fallback ────────────────────────────────────────────────
  res.status(500).json({ error: 'Internal server error' });
};
