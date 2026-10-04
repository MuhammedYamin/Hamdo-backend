import * as jose from 'jose';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { prisma } from '../lib/prisma.js';
import { signAccessToken, signRefreshToken } from '../utils/jwt.js';
import { generateRandomToken } from '../utils/tokens.js';
import { createSession } from './session.service.js';
import { AuthError, toApiUser, type ApiUser } from './auth.service.js';

// ─────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────

const APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';
const APPLE_ISSUER = 'https://appleid.apple.com';

const REFRESH_TTL_MS = (() => {
  const raw = process.env.JWT_REFRESH_EXPIRES ?? '30d';
  const m = /^(\d+)([smhd])$/.exec(raw);
  if (!m || !m[1] || !m[2]) {
    throw new AuthError('CONFIG', `Invalid JWT_REFRESH_EXPIRES: ${raw}`);
  }
  const n = Number(m[1]);
  const mult: Record<'s' | 'm' | 'h' | 'd', number> = {
    s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000,
  };
  return n * mult[m[2] as 's' | 'm' | 'h' | 'd'];
})();

// ─────────────────────────────────────────────
// Verified profile
// ─────────────────────────────────────────────

export interface VerifiedProfile {
  providerId: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

// ─────────────────────────────────────────────
// Google verification
// ─────────────────────────────────────────────

const googleClient = new OAuth2Client();

const getGoogleAudiences = (): string[] => {
  const ids = [
    process.env.GOOGLE_WEB_CLIENT_ID,
    process.env.GOOGLE_IOS_CLIENT_ID,
    process.env.GOOGLE_ANDROID_CLIENT_ID,
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
  if (ids.length === 0) {
    throw new AuthError('CONFIG', 'No Google client IDs configured');
  }
  return ids;
};

export const verifyGoogleToken = async (idToken: string): Promise<VerifiedProfile> => {
  if (typeof idToken !== 'string' || idToken.length === 0) {
    throw new AuthError('OAUTH_TOKEN_INVALID', 'Empty Google ID token');
  }
  if (idToken.length > 8192) {
    throw new AuthError('OAUTH_TOKEN_INVALID', 'Google ID token too long');
  }

  let payload: TokenPayload | undefined;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: getGoogleAudiences(),
    });
    payload = ticket.getPayload();
  } catch (err) {
    throw new AuthError(
      'OAUTH_TOKEN_INVALID',
      `Google token verification failed: ${(err as Error).message}`
    );
  }

  if (!payload || typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new AuthError('OAUTH_TOKEN_INVALID', 'Google token missing sub claim');
  }
  if (typeof payload.email !== 'string' || payload.email.length === 0) {
    throw new AuthError('OAUTH_EMAIL_MISSING', 'Google account has no email');
  }
  if (payload.email_verified !== true) {
    throw new AuthError('OAUTH_EMAIL_NOT_VERIFIED', 'Google email is not verified');
  }

  return {
    providerId: payload.sub,
    email: payload.email.toLowerCase(),
    emailVerified: true,
    name: typeof payload.name === 'string' ? payload.name : null,
    picture: typeof payload.picture === 'string' ? payload.picture : null,
  };
};

// ─────────────────────────────────────────────
// Apple verification
// ─────────────────────────────────────────────

let appleJwks: ReturnType<typeof jose.createRemoteJWKSet> | null = null;

const getAppleJwks = () => {
  if (!appleJwks) {
    appleJwks = jose.createRemoteJWKSet(new URL(APPLE_JWKS_URL), {
      cooldownDuration: 30_000,
      cacheMaxAge: 24 * 60 * 60 * 1000,
    });
  }
  return appleJwks;
};

const getAppleAudiences = (): string[] => {
  const ids = [
    process.env.APPLE_BUNDLE_ID,
    process.env.APPLE_SERVICE_ID,
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
  if (ids.length === 0) {
    throw new AuthError('CONFIG', 'No Apple client IDs configured');
  }
  return ids;
};

export const verifyAppleToken = async (identityToken: string): Promise<VerifiedProfile> => {
  if (typeof identityToken !== 'string' || identityToken.length === 0) {
    throw new AuthError('OAUTH_TOKEN_INVALID', 'Empty Apple identity token');
  }
  if (identityToken.length > 8192) {
    throw new AuthError('OAUTH_TOKEN_INVALID', 'Apple identity token too long');
  }

  let payload: jose.JWTPayload;
  try {
    const result = await jose.jwtVerify(identityToken, getAppleJwks(), {
      issuer: APPLE_ISSUER,
      audience: getAppleAudiences(),
    });
    payload = result.payload;
  } catch (err) {
    throw new AuthError(
      'OAUTH_TOKEN_INVALID',
      `Apple token verification failed: ${(err as Error).message}`
    );
  }

  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new AuthError('OAUTH_TOKEN_INVALID', 'Apple token missing sub claim');
  }

  const rawEmail = typeof payload.email === 'string' ? payload.email : null;
  const rawVerified = payload.email_verified;
  const emailVerified = rawVerified === true || rawVerified === 'true';

  return {
    providerId: payload.sub,
    email: rawEmail ? rawEmail.toLowerCase() : null,
    emailVerified,
    name: null,
    picture: null,
  };
};

// ─────────────────────────────────────────────
// User resolution — find, link, or create
// ─────────────────────────────────────────────

export type OAuthProvider = 'google' | 'apple';

export interface HandleOAuthInput {
  provider: OAuthProvider;
  profile: VerifiedProfile;
  appleFullName?: { givenName?: string | null; familyName?: string | null } | null;
  userAgent: string | null;
  ipAddress: string | null;
}

export interface OAuthResult {
  user: ApiUser;
  accessToken: string;
  refreshToken: string;
  linked: boolean;
  created: boolean;
}

const deriveAppleName = (
  fullName: HandleOAuthInput['appleFullName']
): string | null => {
  if (!fullName) return null;
  const parts = [fullName.givenName, fullName.familyName]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .map((s) => s.trim());
  return parts.length > 0 ? parts.join(' ') : null;
};

/**
 * Find, link, or create a user from a verified OAuth profile.
 *
 * Prisma's generated types cannot narrow a union property key in
 * `where: { [idCol]: ... }` form, so provider-specific calls are
 * branched explicitly. Two extra lines, fully type-safe.
 */
export const handleOAuthSignIn = async (
  input: HandleOAuthInput
): Promise<OAuthResult> => {
  const { provider, profile } = input;

  // 1. Returning user by provider ID
  let user =
    provider === 'google'
      ? await prisma.user.findUnique({ where: { googleId: profile.providerId } })
      : await prisma.user.findUnique({ where: { appleId: profile.providerId } });

  let linked = false;
  let created = false;

  if (user) {
    // Refresh display fields if the IdP gave us newer ones
    const updates: Record<string, unknown> = {};
    if (profile.name && profile.name !== user.name) updates['name'] = profile.name;
    if (profile.picture && profile.picture !== user.avatarUrl) {
      updates['avatarUrl'] = profile.picture;
    }
    if (Object.keys(updates).length > 0) {
      user = await prisma.user.update({ where: { id: user.id }, data: updates });
    }
  } else if (profile.email) {
    // 2. Lookup by email — possible account link
    const existing = await prisma.user.findUnique({ where: { email: profile.email } });

    if (existing) {
      if (!profile.emailVerified) {
        throw new AuthError(
          'OAUTH_EMAIL_NOT_VERIFIED',
          'Provider email is not verified; cannot link to existing account'
        );
      }

      const appleName = provider === 'apple' ? deriveAppleName(input.appleFullName) : null;

      const commonFields: Record<string, unknown> = {
        ...(existing.emailVerified ? {} : { emailVerified: true }),
        ...(existing.name ? {} : { name: profile.name ?? appleName ?? null }),
        ...(existing.avatarUrl ? {} : { avatarUrl: profile.picture ?? null }),
      };

      user =
        provider === 'google'
          ? await prisma.user.update({
              where: { id: existing.id },
              data: { googleId: profile.providerId, ...commonFields },
            })
          : await prisma.user.update({
              where: { id: existing.id },
              data: { appleId: profile.providerId, ...commonFields },
            });

      linked = true;
    } else {
      const appleName = provider === 'apple' ? deriveAppleName(input.appleFullName) : null;

      user =
        provider === 'google'
          ? await prisma.user.create({
              data: {
                email: profile.email,
                name: profile.name ?? null,
                avatarUrl: profile.picture ?? null,
                provider,
                googleId: profile.providerId,
                emailVerified: profile.emailVerified,
              },
            })
          : await prisma.user.create({
              data: {
                email: profile.email,
                name: appleName ?? null,
                avatarUrl: null,
                provider,
                appleId: profile.providerId,
                emailVerified: profile.emailVerified,
              },
            });

      created = true;
    }
  } else {
    throw new AuthError('OAUTH_EMAIL_MISSING', 'Provider returned no email');
  }

  // 4. Issue our own tokens and open a session
  const jti = generateRandomToken();
  const accessToken = signAccessToken({
    sub: user.id,
    role: user.role === 'SCHOLAR' ? 'SCHOLAR' : 'USER',
    emailVerified: user.emailVerified,
  });
  const refreshToken = signRefreshToken({ sub: user.id, jti });

  await createSession({
    userId: user.id,
    refreshToken,
    userAgent: input.userAgent,
    ipAddress: input.ipAddress,
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });

  user = await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date(), failedLoginAttempts: 0, lockedUntil: null },
  });

  return {
    user: toApiUser (user),
    accessToken,
    refreshToken,
    linked,
    created,
  };
};
