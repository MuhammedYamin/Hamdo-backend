import jwt from 'jsonwebtoken';
import type { SignOptions, JwtPayload } from 'jsonwebtoken';

// ─────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────

const JWT_ISSUER = 'hamdoo-api';
const JWT_AUDIENCE = 'hamdoo-clients';
const ALGORITHM = 'HS256' as const;
const MIN_SECRET_LENGTH = 32;

/**
 * Hard cap on token length. jwt.verify will HMAC the entire input; a 10 MB
 * Authorization header is otherwise a free CPU-burn DoS on every request.
 * Our tokens are ~300-500 chars, so 4 KB is generous for future claims.
 */
const MAX_TOKEN_LENGTH = 4096;

/**
 * Strip `undefined` from the expiresIn type. Required under
 * exactOptionalPropertyTypes: true, which treats an optional property as
 * "absent OR a value — never explicitly undefined".
 */
type SignExpiresIn = NonNullable<SignOptions['expiresIn']>;

// ─────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────

export type TokenRole = 'USER' | 'SCHOLAR';

export interface AccessTokenPayload {
  sub: string;
  role: TokenRole;
  emailVerified: boolean;
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
}

// ─────────────────────────────────────────────
// ERRORS
// ─────────────────────────────────────────────

export class JwtError extends Error {
  public readonly code:
    | 'INVALID'
    | 'EXPIRED'
    | 'MALFORMED'
    | 'WRONG_TYPE'
    | 'CONFIG';

  constructor(code: JwtError['code'], message: string) {
    super(message);
    this.name = 'JwtError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// SECRET / EXPIRY ACCESSORS
// ─────────────────────────────────────────────

const getAccessSecret = (): string => {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new JwtError(
      'CONFIG',
      'JWT_ACCESS_SECRET is missing or shorter than 32 characters'
    );
  }
  return secret;
};

const getRefreshSecret = (): string => {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new JwtError(
      'CONFIG',
      'JWT_REFRESH_SECRET is missing or shorter than 32 characters'
    );
  }
  return secret;
};

const getAccessExpires = (): string => process.env.JWT_ACCESS_EXPIRES ?? '15m';
const getRefreshExpires = (): string => process.env.JWT_REFRESH_EXPIRES ?? '30d';

// ─────────────────────────────────────────────
// SIGN
// ─────────────────────────────────────────────

export const signAccessToken = (payload: AccessTokenPayload): string => {
  const options: SignOptions = {
    algorithm: ALGORITHM,
    expiresIn: getAccessExpires() as SignExpiresIn,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  };

  return jwt.sign(
    {
      sub: payload.sub,
      role: payload.role,
      emailVerified: payload.emailVerified,
      typ: 'access',
    },
    getAccessSecret(),
    options
  );
};

export const signRefreshToken = (payload: RefreshTokenPayload): string => {
  const options: SignOptions = {
    algorithm: ALGORITHM,
    expiresIn: getRefreshExpires() as SignExpiresIn,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    jwtid: payload.jti,
  };

  return jwt.sign(
    {
      sub: payload.sub,
      typ: 'refresh',
    },
    getRefreshSecret(),
    options
  );
};

// ─────────────────────────────────────────────
// VERIFY
// ─────────────────────────────────────────────

const translateVerifyError = (
  err: unknown,
  kind: 'access' | 'refresh'
): JwtError => {
  if (err instanceof jwt.TokenExpiredError) {
    return new JwtError('EXPIRED', `${kind} token expired`);
  }
  if (err instanceof jwt.JsonWebTokenError) {
    return new JwtError('INVALID', `Invalid ${kind} token`);
  }
  return new JwtError('INVALID', `Failed to verify ${kind} token`);
};

const guardLength = (token: string): void => {
  if (typeof token !== 'string' || token.length === 0) {
    throw new JwtError('INVALID', 'Token is empty or not a string');
  }
  if (token.length > MAX_TOKEN_LENGTH) {
    throw new JwtError('INVALID', 'Token exceeds maximum length');
  }
};

export const verifyAccessToken = (token: string): AccessTokenPayload => {
  guardLength(token);

  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(token, getAccessSecret(), {
      algorithms: [ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  } catch (err) {
    throw translateVerifyError(err, 'access');
  }

  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) {
    throw new JwtError('MALFORMED', 'Access token payload is not an object');
  }

  if (decoded.typ !== 'access') {
    throw new JwtError('WRONG_TYPE', 'Expected an access token');
  }

  if (typeof decoded.exp !== 'number') {
    throw new JwtError('MALFORMED', 'Access token missing exp claim');
  }

  if (typeof decoded.sub !== 'string' || decoded.sub.length === 0) {
    throw new JwtError('MALFORMED', 'Access token missing sub claim');
  }

  const role = decoded.role;
  if (role !== 'USER' && role !== 'SCHOLAR') {
    throw new JwtError('MALFORMED', 'Access token has invalid role');
  }

  if (typeof decoded.emailVerified !== 'boolean') {
    throw new JwtError('MALFORMED', 'Access token missing emailVerified claim');
  }

  return {
    sub: decoded.sub,
    role,
    emailVerified: decoded.emailVerified,
  };
};

export const verifyRefreshToken = (token: string): RefreshTokenPayload => {
  guardLength(token);

  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(token, getRefreshSecret(), {
      algorithms: [ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  } catch (err) {
    throw translateVerifyError(err, 'refresh');
  }

  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) {
    throw new JwtError('MALFORMED', 'Refresh token payload is not an object');
  }

  if (decoded.typ !== 'refresh') {
    throw new JwtError('WRONG_TYPE', 'Expected a refresh token');
  }

  if (typeof decoded.exp !== 'number') {
    throw new JwtError('MALFORMED', 'Refresh token missing exp claim');
  }

  if (typeof decoded.sub !== 'string' || decoded.sub.length === 0) {
    throw new JwtError('MALFORMED', 'Refresh token missing sub claim');
  }

  if (typeof decoded.jti !== 'string' || decoded.jti.length === 0) {
    throw new JwtError('MALFORMED', 'Refresh token missing jti claim');
  }

  return {
    sub: decoded.sub,
    jti: decoded.jti,
  };
};
