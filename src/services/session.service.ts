import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';

// ─────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────

export class SessionError extends Error {
  public readonly code:
    | 'CONFIG'
    | 'INVALID_SESSION'
    | 'SESSION_EXPIRED'
    | 'REUSE_DETECTED'
    | 'DB_ERROR';

  constructor(code: SessionError['code'], message: string) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// Hash
//
// Refresh tokens are stored as HMAC-SHA256 digests, keyed by
// JWT_REFRESH_SECRET. Two properties:
//   - DB leak alone is useless — attacker also needs the pepper.
//   - Fast lookup (indexed unique column) — SHA, not bcrypt.
// bcrypt is unnecessary here because the input is a signed JWT with
// 256 bits of jti entropy; brute-force is not feasible.
// ─────────────────────────────────────────────

const getPepper = (): string => {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret || secret.length < 32) {
    throw new SessionError('CONFIG', 'JWT_REFRESH_SECRET missing or too short');
  }
  return secret;
};

export const hashRefreshToken = (rawToken: string): string => {
  return crypto
    .createHmac('sha256', getPepper())
    .update(rawToken, 'utf8')
    .digest('hex');
};

// ─────────────────────────────────────────────
// Session shape returned to callers
// ─────────────────────────────────────────────

export interface SessionRecord {
  id: string;
  userId: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  rotatedAt: Date | null;
}

// ─────────────────────────────────────────────
// createSession
// ─────────────────────────────────────────────

export interface CreateSessionInput {
  userId: string;
  /** Raw JWT (the one we hand to the client). Stored as a hash. */
  refreshToken: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
}

export const createSession = async (
  input: CreateSessionInput
): Promise<SessionRecord> => {
  if (!input.userId) throw new SessionError('DB_ERROR', 'userId required');
  if (!input.refreshToken) throw new SessionError('DB_ERROR', 'refreshToken required');
  if (!(input.expiresAt instanceof Date) || Number.isNaN(input.expiresAt.getTime())) {
    throw new SessionError('DB_ERROR', 'expiresAt must be a valid Date');
  }

  const hashed = hashRefreshToken(input.refreshToken);

  try {
    const row = await prisma.session.create({
      data: {
        userId: input.userId,
        refreshToken: hashed,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
        expiresAt: input.expiresAt,
      },
    });
    return {
      id: row.id,
      userId: row.userId,
      userAgent: row.userAgent,
      ipAddress: row.ipAddress,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      rotatedAt: row.rotatedAt,
    };
  } catch (err) {
    throw new SessionError('DB_ERROR', `createSession failed: ${(err as Error).message}`);
  }
};

// ─────────────────────────────────────────────
// findActiveByRawToken
// ─────────────────────────────────────────────

/**
 * Looks up a session by the raw refresh token.
 *
 * Returns null when the token is unknown OR the session has been
 * revoked. Callers that need to distinguish these cases (reuse
 * detection during rotation) must use findAnyByRawToken instead.
 */
export const findActiveByRawToken = async (
  rawToken: string
): Promise<SessionRecord | null> => {
  const hashed = hashRefreshToken(rawToken);
  const row = await prisma.session.findUnique({ where: { refreshToken: hashed } });
  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt.getTime() <= Date.now()) return null;
  return {
    id: row.id,
    userId: row.userId,
    userAgent: row.userAgent,
    ipAddress: row.ipAddress,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    rotatedAt: row.rotatedAt,
  };
};

// ─────────────────────────────────────────────
// rotateSession
// ─────────────────────────────────────────────

export interface RotateSessionInput {
  oldRefreshToken: string;
  newRefreshToken: string;
  newExpiresAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
}

export interface RotateSessionResult {
  userId: string;
  newSessionId: string;
}

/**
 * Rotation with reuse detection.
 *
 * Flow:
 *   1. Look up the old token's session (including revoked ones).
 *   2. Unknown → INVALID_SESSION.
 *   3. Already revoked → REUSE_DETECTED. Revoke every session for
 *      that user before throwing.
 *   4. Expired → SESSION_EXPIRED.
 *   5. Atomic conditional revoke (WHERE revokedAt IS NULL). Count 0
 *      means another request already rotated it — also REUSE_DETECTED.
 *   6. Create the new session and return.
 *
 * The atomic step (5) is what makes concurrent reuse safe. Two
 * simultaneous rotates of the same token cannot both succeed — the
 * loser's count is 0, which we treat as reuse.
 */
 export const rotateSession = async (
   input: RotateSessionInput
 ): Promise<RotateSessionResult> => {
   const oldHash = hashRefreshToken(input.oldRefreshToken);

   const existing = await prisma.session.findUnique({
     where: { refreshToken: oldHash },
   });

   if (!existing) {
     throw new SessionError('INVALID_SESSION', 'Session not found');
   }

   // Reuse detection: only sessions revoked BY ROTATION count.
   // A session revoked by logout/logout-all/password-reset is just
   // invalid — not a replay of a consumed token.
   if (existing.rotatedAt) {
     await revokeAllForUser(existing.userId);
     throw new SessionError('REUSE_DETECTED', 'Refresh token reuse detected');
   }

   // Revoked but not by rotation → explicit logout. Just invalid.
   if (existing.revokedAt) {
     throw new SessionError('INVALID_SESSION', 'Session revoked');
   }

   if (existing.expiresAt.getTime() <= Date.now()) {
     throw new SessionError('SESSION_EXPIRED', 'Session expired');
   }

   // Atomic rotate. Only succeeds if the row is still unrevoked and
   // unrotated. Loser of a race gets count=0 → treated as reuse because
   // the winner just consumed the token.
   const rotated = await prisma.session.updateMany({
     where: { id: existing.id, revokedAt: null, rotatedAt: null },
     data: { revokedAt: new Date(), rotatedAt: new Date() },
   });

   if (rotated.count === 0) {
     await revokeAllForUser(existing.userId);
     throw new SessionError('REUSE_DETECTED', 'Refresh token reuse detected');
   }

   const newHash = hashRefreshToken(input.newRefreshToken);

   try {
     const fresh = await prisma.session.create({
       data: {
         userId: existing.userId,
         refreshToken: newHash,
         userAgent: input.userAgent,
         ipAddress: input.ipAddress,
         expiresAt: input.newExpiresAt,
       },
     });
     return { userId: existing.userId, newSessionId: fresh.id };
   } catch (err) {
     throw new SessionError('DB_ERROR', `rotateSession create failed: ${(err as Error).message}`);
   }
 };
// ─────────────────────────────────────────────
// revokeSession (by id)
// ─────────────────────────────────────────────

export const revokeSession = async (sessionId: string): Promise<void> => {
  await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
};

// ─────────────────────────────────────────────
// revokeByRawToken
// ─────────────────────────────────────────────

export const revokeByRawToken = async (rawToken: string): Promise<void> => {
  const hashed = hashRefreshToken(rawToken);
  await prisma.session.updateMany({
    where: { refreshToken: hashed, revokedAt: null },
    data: { revokedAt: new Date() },
  });
};

// ─────────────────────────────────────────────
// revokeAllForUser
// ─────────────────────────────────────────────

export const revokeAllForUser = async (userId: string): Promise<number> => {
  const result = await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
};

// ─────────────────────────────────────────────
// cleanupExpiredSessions
//
// Deletes sessions whose expiresAt is in the past. Revoked sessions
// past their natural expiry are also deleted — no longer needed for
// reuse detection because the JWT itself is already invalid.
//
// Intended to run on a schedule (e.g. daily cron on the VPS).
// ─────────────────────────────────────────────

export const cleanupExpiredSessions = async (): Promise<number> => {
  const result = await prisma.session.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  return result.count;
};
