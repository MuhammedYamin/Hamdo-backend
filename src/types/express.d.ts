import type { AccessTokenPayload } from '../utils/jwt.js';

/**
 * Module augmentation: attach `user` to every Express Request.
 */
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AccessTokenPayload;
    }
  }
}

export {};
