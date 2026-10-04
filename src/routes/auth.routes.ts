import express from 'express';
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import redisClient from '../config/redis.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/requireAuth.js';
import {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
  refreshSchema,
  logoutSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  updateProfileSchema,
  googleAuthSchema,
  appleAuthSchema,
} from '../validators/auth.validators.js';
import * as authController from '../controllers/auth.controller.js';

const router = express.Router();

// ─────────────────────────────────────────────
// Per-endpoint rate limiters
//
// These stack on top of the global /api/* limiter. The global one
// protects against blanket abuse; these protect specific flows that
// are more expensive (bcrypt, SMTP, Turnstile) or more sensitive.
// ─────────────────────────────────────────────

const makeAuthLimiter = (windowMs: number, max: number, prefix: string) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    store: new RedisStore({
      sendCommand: (...args: string[]) =>
        redisClient.sendCommand(args as string[]) as Promise<any>,
      prefix: `rl:auth:${prefix}:`,
    }),
    message: { error: 'Too many requests', code: 'RATE_LIMITED' },
  });

// Registration: expensive (bcrypt) + downstream effect (email).
const registerLimiter = makeAuthLimiter(60 * 60 * 1000, 5, 'register');

// Login: brute-force surface. Account lockout in the service is the
// per-account defense; this limiter is the per-IP defense.
const loginLimiter = makeAuthLimiter(15 * 60 * 1000, 10, 'login');

// Password reset: prevents email-bombing a known address.
const forgotPasswordLimiter = makeAuthLimiter(60 * 60 * 1000, 3, 'forgot');

// Resend verification: prevents OTP flooding.
const resendVerificationLimiter = makeAuthLimiter(15 * 60 * 1000, 3, 'resend');

// Refresh: legitimate clients refresh every ~14 min. 60/15min is generous
// headroom for retries while still capping scripted abuse.
const refreshLimiter = makeAuthLimiter(15 * 60 * 1000, 60, 'refresh');

// OAuth: the client talks to Google/Apple directly; our endpoint just
// verifies a token. Light limiter to cap scripted verification attempts.
const oauthLimiter = makeAuthLimiter(15 * 60 * 1000, 20, 'oauth');

// ─────────────────────────────────────────────
// Public routes
// ─────────────────────────────────────────────

router.post('/register', registerLimiter, validate(registerSchema), authController.register);

router.post('/login', loginLimiter, validate(loginSchema), authController.login);

router.post('/refresh', refreshLimiter, validate(refreshSchema), authController.refresh);

router.post('/logout', validate(logoutSchema), authController.logout);

router.post('/forgot-password', forgotPasswordLimiter, validate(forgotPasswordSchema), authController.forgotPassword);

router.post('/reset-password', validate(resetPasswordSchema), authController.resetPassword);

router.post('/google', oauthLimiter, validate(googleAuthSchema), authController.googleAuth);

router.post('/apple', oauthLimiter, validate(appleAuthSchema), authController.appleAuth);

// ─────────────────────────────────────────────
// Authenticated routes
// ─────────────────────────────────────────────

router.post('/verify-email', requireAuth, validate(verifyEmailSchema), authController.verifyEmail);

router.post('/resend-verification', requireAuth, resendVerificationLimiter, authController.resendVerification);

router.post('/logout-all', requireAuth, authController.logoutAll);

router.get('/me', requireAuth, authController.getMe);

router.patch('/me', requireAuth, validate(updateProfileSchema), authController.updateMe);

export default router;
