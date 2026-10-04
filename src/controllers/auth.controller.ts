import type { Request, Response, NextFunction } from 'express';
import {
  registerUser,
  login as loginFlow,
  refresh as refreshFlow,
  logout as logoutFlow,
  logoutAll as logoutAllFlow,
  getMe as getMeFlow,
  updateMe as updateMeFlow,
  verifyEmail as verifyEmailFlow,
  resendVerification as resendVerificationFlow,
  forgotPassword as forgotPasswordFlow,
  resetPassword as resetPasswordFlow,
  AuthError,
} from '../services/auth.service.js';
import {
  verifyGoogleToken,
  verifyAppleToken,
  handleOAuthSignIn,
} from '../services/oauth.service.js';

// ─────────────────────────────────────────────
// Client context extraction
// ─────────────────────────────────────────────

/**
 * Conditional spread for remoteIp. Under exactOptionalPropertyTypes,
 * an optional `remoteIp?: string` cannot accept an explicit
 * `undefined`. Spread-in-place only when defined.
 */
const clientContext = (req: Request) => ({
  userAgent: req.get('User-Agent') ?? null,
  ipAddress: req.ip ?? null,
  ...(req.ip ? { remoteIp: req.ip } : {}),
});

// ─────────────────────────────────────────────
// AuthError → HTTP mapping
// ─────────────────────────────────────────────

interface ErrorMapping { status: number; code: string; message: string; }

const ERROR_MAP: Record<AuthError['code'], ErrorMapping> = {
  INVALID_CREDENTIALS:      { status: 401, code: 'INVALID_CREDENTIALS',      message: 'Invalid email or password' },
  ACCOUNT_LOCKED:           { status: 423, code: 'ACCOUNT_LOCKED',           message: 'Account temporarily locked. Try again later.' },
  EMAIL_TAKEN:              { status: 409, code: 'EMAIL_TAKEN',              message: 'Email is already registered' },
  INVALID_OTP:              { status: 400, code: 'INVALID_OTP',              message: 'Invalid verification code' },
  OTP_EXPIRED:              { status: 400, code: 'OTP_EXPIRED',              message: 'Verification code has expired' },
  NO_PENDING_VERIFICATION:  { status: 400, code: 'NO_PENDING_VERIFICATION',  message: 'No pending verification' },
  ALREADY_VERIFIED:         { status: 409, code: 'ALREADY_VERIFIED',         message: 'Email is already verified' },
  INVALID_SESSION:          { status: 401, code: 'INVALID_SESSION',          message: 'Please sign in again' },
  SESSION_EXPIRED:          { status: 401, code: 'SESSION_EXPIRED',          message: 'Session expired' },
  REUSE_DETECTED:           { status: 401, code: 'REUSE_DETECTED',           message: 'Session invalidated for security. Please sign in again.' },
  USER_NOT_FOUND:           { status: 404, code: 'NOT_FOUND',                message: 'Not found' },
  INVALID_RESET_TOKEN:      { status: 400, code: 'INVALID_RESET_TOKEN',      message: 'Invalid or expired reset link' },
  RESET_TOKEN_EXPIRED:      { status: 400, code: 'RESET_TOKEN_EXPIRED',      message: 'Reset link has expired' },
  BOT_CHECK_FAILED:         { status: 400, code: 'BOT_CHECK_FAILED',         message: 'Bot verification failed' },
  SERVER_ERROR:             { status: 500, code: 'INTERNAL_ERROR',           message: 'Internal server error' },
  CONFIG:                   { status: 500, code: 'INTERNAL_ERROR',           message: 'Internal server error' },
  OAUTH_TOKEN_INVALID:      { status: 401, code: 'OAUTH_TOKEN_INVALID',      message: 'Sign-in could not be verified' },
  OAUTH_EMAIL_MISSING:      { status: 400, code: 'OAUTH_EMAIL_MISSING',      message: 'Provider did not return an email' },
  OAUTH_EMAIL_NOT_VERIFIED: { status: 400, code: 'OAUTH_EMAIL_NOT_VERIFIED', message: 'Email not verified by provider' },
};

const respondAuthError = (err: unknown, res: Response): boolean => {
  if (!(err instanceof AuthError)) return false;
  const m = ERROR_MAP[err.code];
  res.status(m.status).json({ error: m.message, code: m.code });
  return true;
};

const requireUser = (req: Request, res: Response): string | null => {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized', code: 'MISSING_TOKEN' });
    return null;
  }
  return req.user.sub;
};

// ─────────────────────────────────────────────
// Public handlers
// ─────────────────────────────────────────────

export const register = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const body = req.body as Record<string, unknown>;
    const result = await registerUser({
      ...(body as unknown as Parameters<typeof registerUser>[0]),
      ...clientContext(req),
    });
    res.status(201).json({ data: result });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const body = req.body as Record<string, unknown>;
    const result = await loginFlow({
      ...(body as unknown as Parameters<typeof loginFlow>[0]),
      ...clientContext(req),
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const body = req.body as { refreshToken: string };
    const result = await refreshFlow({
      refreshToken: body.refreshToken,
      userAgent: req.get('User-Agent') ?? null,
      ipAddress: req.ip ?? null,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const body = req.body as { refreshToken: string };
    await logoutFlow(body.refreshToken);
    res.status(200).json({ data: { success: true } });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const forgotPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const body = req.body as Record<string, unknown>;
    await forgotPasswordFlow({
      ...(body as unknown as Parameters<typeof forgotPasswordFlow>[0]),
      ...clientContext(req),
    });
    res.status(200).json({ data: { success: true } });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const resetPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const body = req.body as { token: string; newPassword: string };
    await resetPasswordFlow(body);
    res.status(200).json({ data: { success: true } });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

// ─────────────────────────────────────────────
// Authenticated handlers
// ─────────────────────────────────────────────

export const verifyEmail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const body = req.body as { otp: string };
    const result = await verifyEmailFlow({ userId, otp: body.otp });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const resendVerification = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    await resendVerificationFlow({ userId });
    res.status(200).json({ data: { success: true } });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const logoutAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const revoked = await logoutAllFlow(userId);
    res.status(200).json({ data: { revoked } });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const user = await getMeFlow(userId);
    res.status(200).json({ data: user });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const updateMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const body = req.body as Record<string, unknown>;
    const user = await updateMeFlow({
      userId,
      ...(body as unknown as Omit<Parameters<typeof updateMeFlow>[0], 'userId'>),
    });
    res.status(200).json({ data: user });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const googleAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const body = req.body as { idToken: string };
    const profile = await verifyGoogleToken(body.idToken);
    const result = await handleOAuthSignIn({
      provider: 'google',
      profile,
      userAgent: req.get('User-Agent') ?? null,
      ipAddress: req.ip ?? null,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};

export const appleAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const body = req.body as {
      identityToken: string;
      fullName?: { givenName?: string | null; familyName?: string | null } | null;
    };
    const profile = await verifyAppleToken(body.identityToken);
    const result = await handleOAuthSignIn({
      provider: 'apple',
      profile,
      appleFullName: body.fullName ?? null,
      userAgent: req.get('User-Agent') ?? null,
      ipAddress: req.ip ?? null,
    });
    res.status(200).json({ data: result });
  } catch (err) {
    if (respondAuthError(err, res)) return;
    next(err);
  }
};
