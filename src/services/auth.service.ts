import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/jwt.js';
import { generateOTP, generateRandomToken, timingSafeEqual } from '../utils/tokens.js';
import { verifyTurnstileToken, TurnstileError } from './turnstile.service.js';
import {
  createSession,
  rotateSession,
  revokeByRawToken,
  revokeAllForUser,
  SessionError,
} from './session.service.js';
import { sendEmail } from './email/index.js';
import { renderVerifyEmail } from './email/templates/verifyEmail.js';
import { renderResetPassword } from './email/templates/resetPassword.js';

// ─────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────

export class AuthError extends Error {
  public readonly code:
    | 'INVALID_CREDENTIALS'
    | 'ACCOUNT_LOCKED'
    | 'EMAIL_TAKEN'
    | 'INVALID_OTP'
    | 'OTP_EXPIRED'
    | 'NO_PENDING_VERIFICATION'
    | 'ALREADY_VERIFIED'
    | 'INVALID_SESSION'
    | 'SESSION_EXPIRED'
    | 'REUSE_DETECTED'
    | 'USER_NOT_FOUND'
    | 'INVALID_RESET_TOKEN'
    | 'RESET_TOKEN_EXPIRED'
    | 'BOT_CHECK_FAILED'
    | 'SERVER_ERROR'
    | 'CONFIG'
    | 'OAUTH_TOKEN_INVALID'
    | 'OAUTH_EMAIL_MISSING'
    | 'OAUTH_EMAIL_NOT_VERIFIED';

  constructor(code: AuthError['code'], message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────

const OTP_TTL_MS = 15 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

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
  const unit = m[2] as 's' | 'm' | 'h' | 'd';
  return n * mult[unit];
})();

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

const getResetPepper = (): string => {
  const s = process.env.JWT_REFRESH_SECRET;
  if (!s || s.length < 32) throw new AuthError('CONFIG', 'JWT_REFRESH_SECRET missing');
  return s;
};

const hashResetToken = (raw: string): string =>
  crypto.createHmac('sha256', getResetPepper()).update(raw, 'utf8').digest('hex');

const toWireDob = (iso: string | null): string | null => {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m || !m[1] || !m[2] || !m[3]) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
};

export interface ApiUser {
  id: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  provider: string;
  emailVerified: boolean;
  role: 'USER' | 'SCHOLAR';
  scholarStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  gender: string | null;
  dob: string | null;
  phone: string | null;
  bio: string | null;
  isPremium: boolean;
  createdAt: string;
  updatedAt: string;
}

type DbUser = {
  id: string;
  email: string | null;
  name: string | null;
  bio: string | null;
  isPremium: boolean;
  avatarUrl: string | null;
  provider: string;
  emailVerified: boolean;
  role: string;
  scholarStatus: string;
  gender: string | null;
  dob: string | null;
  phone: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export const toApiUser = (user: DbUser): ApiUser => {
  const role = user.role === 'SCHOLAR' ? 'SCHOLAR' : 'USER';
  const validStatuses = ['NONE', 'PENDING', 'APPROVED', 'REJECTED'] as const;
  const scholarStatus = (validStatuses as readonly string[]).includes(user.scholarStatus)
    ? (user.scholarStatus as ApiUser['scholarStatus'])
    : 'NONE';
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    bio: user.bio,
    isPremium: user.isPremium,
    avatarUrl: user.avatarUrl,
    provider: user.provider,
    emailVerified: user.emailVerified,
    role,
    scholarStatus,
    gender: user.gender,
    dob: toWireDob(user.dob),
    phone: user.phone,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
};

// Timing-attack protection on login: always run a bcrypt compare, even
// when the email doesn't exist. Compute the dummy hash once, lazily.
const DUMMY_PASSWORD = 'dummy-password-for-timing-protection-9f8e7d6c';
let dummyHashPromise: Promise<string> | null = null;
const getDummyHash = (): Promise<string> => {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(DUMMY_PASSWORD);
  return dummyHashPromise;
};

const requireTurnstile = async (token: string, remoteIp?: string): Promise<void> => {
  try {
    await verifyTurnstileToken(token, remoteIp);
  } catch (err) {
    if (err instanceof TurnstileError) {
      if (err.code === 'CONFIG' || err.code === 'INVALID_RESPONSE') {
        throw new AuthError('SERVER_ERROR', 'Bot verification unavailable');
      }
      throw new AuthError('BOT_CHECK_FAILED', 'Bot verification failed');
    }
    throw err;
  }
};

/**
 * Fire-and-forget email dispatch.
 *
 * Takes a thunk, not a promise. Reason: sendEmail() can throw
 * SYNCHRONOUSLY when the router cannot be built (unknown provider,
 * missing config). If we passed `sendEmail({...})` directly, that
 * throw would escape this helper entirely and bubble up to the
 * controller — killing registration when email config is broken.
 *
 * With a thunk, both sync throws and async rejections are caught.
 * Registration must succeed even if email delivery is dead.
 */
const fireAndForgetEmail = (
  sendFn: () => Promise<void>,
  label: string
): void => {
  try {
    sendFn().catch((err) => {
      console.error(`[auth] ${label} email failed:`, err);
    });
  } catch (err) {
    console.error(`[auth] ${label} email setup failed:`, err);
  }
};

// ─────────────────────────────────────────────
// Result types
// ─────────────────────────────────────────────

export interface AuthResult {
  user: ApiUser;
  accessToken: string;
  refreshToken: string;
}

export interface VerifyEmailResult {
  user: ApiUser;
  accessToken: string;
}

// ─────────────────────────────────────────────
// registerUser
// ─────────────────────────────────────────────

export interface RegisterInput {
  email: string;
  password: string;
  name: string;
  phone: string;
  gender?: 'male' | 'female' | 'other';
  dob?: string;
  turnstileToken: string;
  remoteIp?: string;
  userAgent: string | null;
  ipAddress: string | null;
}

export const registerUser = async (input: RegisterInput): Promise<AuthResult> => {
  await requireTurnstile(input.turnstileToken, input.remoteIp);

  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw new AuthError('EMAIL_TAKEN', 'Email is already registered');
  }

  const passwordHash = await hashPassword(input.password);

  const user = await prisma.user.create({
    data: {
      email: input.email,
      name: input.name,
      passwordHash,
      provider: 'email',
      emailVerified: false,
      gender: input.gender ?? null,
      dob: input.dob ?? null,
      phone: input.phone,
    },
  });

  const jti = generateRandomToken();
  const accessToken = signAccessToken({
    sub: user.id,
    role: user.role === 'SCHOLAR' ? 'SCHOLAR' : 'USER',
    emailVerified: false,
  });
  const refreshToken = signRefreshToken({ sub: user.id, jti });
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);

  try {
    await createSession({
      userId: user.id,
      refreshToken,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
      expiresAt,
    });
  } catch (err) {
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    throw err;
  }

  return { user: toApiUser(user), accessToken, refreshToken };
};
// ─────────────────────────────────────────────
// verifyEmail
// ─────────────────────────────────────────────

export interface VerifyEmailInput {
  userId: string;
  otp: string;
}

export const verifyEmail = async (input: VerifyEmailInput): Promise<VerifyEmailResult> => {
  const user = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!user) throw new AuthError('USER_NOT_FOUND', 'User not found');

  if (user.emailVerified) {
    // Idempotent — reissue tokens, no DB change.
    const accessToken = signAccessToken({
      sub: user.id,
      role: user.role === 'SCHOLAR' ? 'SCHOLAR' : 'USER',
      emailVerified: true,
    });
    return { user: toApiUser(user), accessToken };
  }

  if (!user.emailVerificationToken || !user.emailVerificationExpires) {
    throw new AuthError('NO_PENDING_VERIFICATION', 'No pending verification');
  }

  if (user.emailVerificationExpires.getTime() <= Date.now()) {
    throw new AuthError('OTP_EXPIRED', 'Verification code has expired');
  }

  if (!timingSafeEqual(user.emailVerificationToken, input.otp)) {
    throw new AuthError('INVALID_OTP', 'Invalid verification code');
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerified: true,
      emailVerificationToken: null,
      emailVerificationExpires: null,
    },
  });

  const accessToken = signAccessToken({
    sub: updated.id,
    role: updated.role === 'SCHOLAR' ? 'SCHOLAR' : 'USER',
    emailVerified: true,
  });

  return { user: toApiUser(updated), accessToken };
};

// ─────────────────────────────────────────────
// resendVerification
// ─────────────────────────────────────────────

export interface ResendVerificationInput {
  userId: string;
}

export const resendVerification = async (
  input: ResendVerificationInput
): Promise<void> => {
  const user = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!user) throw new AuthError('USER_NOT_FOUND', 'User not found');
  if (user.emailVerified) throw new AuthError('ALREADY_VERIFIED', 'Email already verified');
  if (!user.email) throw new AuthError('SERVER_ERROR', 'User has no email');

  // Idempotency: if a valid (unexpired) OTP already exists, do not
  // generate a new one. Otherwise the user gets a different code every
  // time they navigate into the OTP screen, invalidating the code they
  // may already have open in their inbox.
  const now = Date.now();
  const hasLiveOtp =
    user.emailVerificationToken !== null &&
    user.emailVerificationExpires !== null &&
    user.emailVerificationExpires.getTime() > now;

  if (hasLiveOtp) {
    return;
  }

  const otp = generateOTP();
  const expires = new Date(now + OTP_TTL_MS);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerificationToken: otp,
      emailVerificationExpires: expires,
    },
  });

  const email = user.email;
  const rendered = renderVerifyEmail({
    name: user.name,
    otp,
    expiresInMinutes: Math.round(OTP_TTL_MS / 60_000),
  });
  fireAndForgetEmail(
    () => sendEmail({ to: email, ...rendered }),
    'resend-verification'
  );
};
// ─────────────────────────────────────────────
// login
// ─────────────────────────────────────────────

export interface LoginInput {
  email: string;
  password: string;
  turnstileToken: string;
  remoteIp?: string;
  userAgent: string | null;
  ipAddress: string | null;
}

export const login = async (input: LoginInput): Promise<AuthResult> => {
  await requireTurnstile(input.turnstileToken, input.remoteIp);

  const user = await prisma.user.findUnique({ where: { email: input.email } });

  // Timing protection: always run a bcrypt compare, even when user is absent.
  if (!user || !user.passwordHash) {
    await verifyPassword(input.password, await getDummyHash());
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password');
  }

  // Lockout enforcement + lazy reset of expired locks.
  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    throw new AuthError('ACCOUNT_LOCKED', 'Account temporarily locked. Try again later.');
  }
  if (user.lockedUntil && user.lockedUntil.getTime() <= Date.now()) {
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });
  }

  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) {
    const attempts = user.failedLoginAttempts + 1;
    const lock = attempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_DURATION_MS) : null;
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: attempts, lockedUntil: lock },
    });
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password');
  }

  // Success: reset counters, stamp lastLoginAt.
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
    },
  });

  const jti = generateRandomToken();
  const accessToken = signAccessToken({
    sub: updated.id,
    role: updated.role === 'SCHOLAR' ? 'SCHOLAR' : 'USER',
    emailVerified: updated.emailVerified,
  });
  const refreshToken = signRefreshToken({ sub: updated.id, jti });
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);

  await createSession({
    userId: updated.id,
    refreshToken,
    userAgent: input.userAgent,
    ipAddress: input.ipAddress,
    expiresAt,
  });

  return { user: toApiUser(updated), accessToken, refreshToken };
};

// ─────────────────────────────────────────────
// refresh
// ─────────────────────────────────────────────

export interface RefreshInput {
  refreshToken: string;
  userAgent: string | null;
  ipAddress: string | null;
}

export const refresh = async (input: RefreshInput): Promise<AuthResult> => {
  let payload: { sub: string; jti: string };
  try {
    payload = verifyRefreshToken(input.refreshToken);
  } catch {
    throw new AuthError('INVALID_SESSION', 'Invalid refresh token');
  }

  const jti = generateRandomToken();
  const newRefreshToken = signRefreshToken({ sub: payload.sub, jti });
  const newExpiresAt = new Date(Date.now() + REFRESH_TTL_MS);

  let userId: string;
  try {
    const result = await rotateSession({
      oldRefreshToken: input.refreshToken,
      newRefreshToken,
      newExpiresAt,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });
    userId = result.userId;
  } catch (err) {
    if (err instanceof SessionError) {
      if (err.code === 'REUSE_DETECTED') {
        throw new AuthError('REUSE_DETECTED', 'Session invalidated');
      }
      if (err.code === 'SESSION_EXPIRED') {
        throw new AuthError('SESSION_EXPIRED', 'Session expired');
      }
      throw new AuthError('INVALID_SESSION', 'Invalid session');
    }
    throw err;
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AuthError('INVALID_SESSION', 'User not found');

  const accessToken = signAccessToken({
    sub: user.id,
    role: user.role === 'SCHOLAR' ? 'SCHOLAR' : 'USER',
    emailVerified: user.emailVerified,
  });

  return { user: toApiUser(user), accessToken, refreshToken: newRefreshToken };
};

// ─────────────────────────────────────────────
// logout
// ─────────────────────────────────────────────

export const logout = async (refreshToken: string): Promise<void> => {
  // Idempotent — revoking an unknown token is a no-op.
  await revokeByRawToken(refreshToken);
};

// ─────────────────────────────────────────────
// logoutAll
// ─────────────────────────────────────────────

export const logoutAll = async (userId: string): Promise<number> => {
  return revokeAllForUser(userId);
};

// ─────────────────────────────────────────────
// getMe
// ─────────────────────────────────────────────

export const getMe = async (userId: string): Promise<ApiUser> => {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AuthError('USER_NOT_FOUND', 'User not found');
  return toApiUser(user);
};

// ─────────────────────────────────────────────
// updateMe
// ─────────────────────────────────────────────

export interface UpdateMeInput {
  userId: string;
  name?: string;
  gender?: 'male' | 'female' | 'other';
  dob?: string;
  phone?: string | null;
  bio?: string | null;
}

export const updateMe = async (input: UpdateMeInput): Promise<ApiUser> => {
  const data: Record<string, unknown> = {};

  if (input.name !== undefined) data['name'] = input.name;
  if (input.gender !== undefined) data['gender'] = input.gender;
  if (input.dob !== undefined) data['dob'] = input.dob;
  if (input.phone !== undefined) data['phone'] = input.phone;
  if (input.bio !== undefined) data['bio'] = input.bio;

  const updated = await prisma.user.update({
    where: { id: input.userId },
    data,
  });
  return toApiUser(updated);
};

// ─────────────────────────────────────────────
// forgotPassword
// ─────────────────────────────────────────────

export interface ForgotPasswordInput {
  email: string;
  turnstileToken: string;
  remoteIp?: string;
}

export const forgotPassword = async (input: ForgotPasswordInput): Promise<void> => {
  await requireTurnstile(input.turnstileToken, input.remoteIp);

  const user = await prisma.user.findUnique({ where: { email: input.email } });

  // Always return success to prevent email enumeration.
  // Only send an email if the account exists.
  if (!user || !user.email) return;

  const raw = generateRandomToken();
  const hash = hashResetToken(raw);
  const expires = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

  await prisma.user.update({
    where: { id: user.id },
    data: { passwordResetToken: hash, passwordResetExpires: expires },
  });

  const appUrl = process.env.APP_URL ?? 'http://localhost:5000';
  const resetUrl = `${appUrl}/reset-password?token=${raw}`;

  const rendered = renderResetPassword({
    name: user.name,
    resetUrl,
    expiresInMinutes: Math.round(PASSWORD_RESET_TTL_MS / 60_000),
  });
  const email = user.email;
  fireAndForgetEmail(
    () => sendEmail({ to: email, ...rendered }),
    'password-reset'
  );
};

// ─────────────────────────────────────────────
// resetPassword
// ─────────────────────────────────────────────

export interface ResetPasswordInput {
  token: string;
  newPassword: string;
}

export const resetPassword = async (input: ResetPasswordInput): Promise<void> => {
  const hash = hashResetToken(input.token);

  const user = await prisma.user.findUnique({ where: { passwordResetToken: hash } });
  if (!user || !user.passwordResetExpires) {
    throw new AuthError('INVALID_RESET_TOKEN', 'Invalid or expired reset link');
  }
  if (user.passwordResetExpires.getTime() <= Date.now()) {
    throw new AuthError('RESET_TOKEN_EXPIRED', 'Reset link has expired');
  }

  const newHash = await hashPassword(input.newPassword);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: newHash,
      passwordResetToken: null,
      passwordResetExpires: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });

  // Password change → kill every session. If the account was compromised,
  // this kicks the attacker out regardless of what tokens they held.
  await revokeAllForUser(user.id);
};
