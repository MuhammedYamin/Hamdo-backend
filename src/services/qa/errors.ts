// ─────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────

export class QaError extends Error {
  public readonly code:
    | 'QUESTION_NOT_FOUND'
    | 'QUESTION_NOT_OPEN'
    | 'QUESTION_ALREADY_CLAIMED'
    | 'QUESTION_NOT_CLAIMED_BY_YOU'
    | 'CLAIM_EXPIRED'
    | 'ALREADY_ANSWERED'
    | 'CANNOT_DELETE_ANSWERED'
    | 'NOT_YOUR_QUESTION'
    | 'CANNOT_ANSWER_OWN_QUESTION'
    | 'CANNOT_CLAIM_OWN_QUESTION'
    | 'CANNOT_REPORT_OWN_CONTENT'
    | 'INVALID_INPUT'
    | 'RATE_LIMITED'
    | 'DB_ERROR';

  constructor(code: QaError['code'], message: string) {
    super(message);
    this.name = 'QaError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────

export const CLAIM_TTL_MS = 15 * 60 * 1000;
export const PUBLIC_QUESTION_DAILY_LIMIT = 5;
export const RATE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_TERMS = 8;
export const SEARCH_MAX_LIMIT = 50;
export const SEARCH_DEFAULT_LIMIT = 20;
export const ALIAS_MAX_ATTEMPTS = 6;

// Content size limits.
//
// TITLE_MAX_LENGTH = 200 matches the DB column `@db.VarChar(200)`.
// Any input longer than this would either be truncated silently by
// MariaDB (data loss) or throw a driver error (bad UX). Enforce here.
//
// BODY_MAX_LENGTH = 15000 is 60 KB at worst-case 4 bytes/char — well
// within MariaDB's TEXT column cap (65,535 bytes). Generous enough for
// the longest real fiqh question, tight enough to reject abuse.
export const TITLE_MIN_LENGTH = 1;
export const TITLE_MAX_LENGTH = 200;
export const BODY_MIN_LENGTH = 1;
export const BODY_MAX_LENGTH = 15000;
