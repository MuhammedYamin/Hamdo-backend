import type { Request, Response, NextFunction } from 'express';
import type { ZodType } from 'zod';

/**
 * Validates req.body against a Zod schema.
 */
export const validate = <T>(schema: ZodType<T>) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      const issues = result.error.issues.map((i) => ({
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

    req.body = result.data;
    next();
  };
};

/**
 * Validates req.query against a Zod schema.
 *
 * Express 5 makes req.query a getter — you cannot reassign it. So we
 * stash the parsed output on res.locals.query and controllers read
 * from there. This is the standard Express 5 pattern.
 */
export const validateQuery = <T>(schema: ZodType<T>) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      const issues = result.error.issues.map((i) => ({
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

    res.locals['query'] = result.data;
    next();
  };
};
