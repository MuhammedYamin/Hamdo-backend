import type { Request, Response, NextFunction } from 'express';
import { z, ZodError } from 'zod';
import { errorHandler } from './errorHandler.js';
import { JwtError } from '../utils/jwt.js';
import { EmailError } from '../services/email/types.js';
import { PasswordError } from '../utils/password.js';
import { TokenError } from '../utils/tokens.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;

const fmt = (n: number): string => n.toString().padStart(2, '0');
const pass = (label: string): void => { passed++; console.log(`[${fmt(passed + failed)}] PASS  ${label}`); };
const fail = (label: string, detail: string): void => { failed++; console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`); };

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

class FakeRes {
  statusCode = 0;
  body: unknown = undefined;
  headersSent = false;
  status(c: number): this { this.statusCode = c; return this; }
  json(b: unknown): this { this.body = b; return this; }
}

const asRes = (f: FakeRes): Response => f as unknown as Response;
const req = {} as Request;
const noop = (() => {}) as NextFunction;

// Capture console.error during a run so we can assert on the log line
// AND on the response body — the two audiences must differ.
const run = (
  err: unknown
): { res: FakeRes; logs: string[] } => {
  const res = new FakeRes();
  const logs: string[] = [];
  const orig = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args.map((a) => (typeof a === 'string' ? a : String(a))).join(' '));
  };
  try {
    errorHandler(err, req, asRes(res), noop);
  } finally {
    console.error = orig;
  }
  return { res, logs };
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

console.log('\n══════════════════════════════════════════════════════════');
console.log(' errorHandler adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

// ─── 1. Unknown errors → generic 500 ─────────────────────────
console.log('── 1. Unknown errors ──');

{
  const { res } = run(new Error('database credentials are abc123'));
  expectEq('unknown → 500', res.statusCode, 500);
  expectEq('unknown → generic body', (res.body as { error: string }).error, 'Internal server error');
  expectEq('unknown → no code field', 'code' in (res.body as object), false);
  expectEq('unknown → no leaks', JSON.stringify(res.body).includes('abc123'), false);
}

{
  const { res } = run('a plain string error');
  expectEq('string error → 500', res.statusCode, 500);
  expectEq('string error → generic body', (res.body as { error: string }).error, 'Internal server error');
}

{
  const { res } = run({ weird: 'object' });
  expectEq('object error → 500', res.statusCode, 500);
}

{
  const { res } = run(null);
  expectEq('null error → 500', res.statusCode, 500);
}

{
  const { res } = run(undefined);
  expectEq('undefined error → 500', res.statusCode, 500);
}

// ─── 2. JwtError mapping ─────────────────────────────────────
console.log('\n── 2. JwtError ──');

{
  const { res } = run(new JwtError('EXPIRED', 'access token expired for user xyz'));
  expectEq('JwtError EXPIRED → 401', res.statusCode, 401);
  expectEq('JwtError EXPIRED → TOKEN_EXPIRED', (res.body as { code: string }).code, 'TOKEN_EXPIRED');
}

{
  const { res } = run(new JwtError('INVALID', 'signature mismatch for user abc'));
  expectEq('JwtError INVALID → 401', res.statusCode, 401);
  expectEq('JwtError INVALID → INVALID_TOKEN', (res.body as { code: string }).code, 'INVALID_TOKEN');
}

{
  const { res } = run(new JwtError('WRONG_TYPE', 'expected refresh, got access'));
  expectEq('JwtError WRONG_TYPE → 401', res.statusCode, 401);
  expectEq('JwtError WRONG_TYPE → INVALID_TOKEN', (res.body as { code: string }).code, 'INVALID_TOKEN');
}

{
  const { res } = run(new JwtError('MALFORMED', 'missing sub'));
  expectEq('JwtError MALFORMED → 401', res.statusCode, 401);
}

{
  const { res } = run(new JwtError('CONFIG', 'JWT_ACCESS_SECRET missing'));
  expectEq('JwtError CONFIG → 500', res.statusCode, 500);
  expectEq('JwtError CONFIG → generic', (res.body as { error: string }).error, 'Internal server error');
  expectEq('JwtError CONFIG → does not leak message', JSON.stringify(res.body).includes('JWT_ACCESS_SECRET'), false);
}

// ─── 3. ZodError ─────────────────────────────────────────────
console.log('\n── 3. ZodError ──');

{
  const schema = z.object({ email: z.string().email(), age: z.number() });
  let zodErr: ZodError | null = null;
  try { schema.parse({ email: 'not-an-email', age: 'x' }); } catch (e) {
    if (e instanceof ZodError) zodErr = e;
  }
  if (!zodErr) throw new Error('failed to construct ZodError');

  const { res } = run(zodErr);
  expectEq('ZodError → 400', res.statusCode, 400);
  expectEq('ZodError → VALIDATION_ERROR', (res.body as { code: string }).code, 'VALIDATION_ERROR');
  const issues = (res.body as { issues: Array<{ path: string; message: string }> }).issues;
  expectEq('ZodError → two issues', issues.length, 2);
  expectEq('issue paths set', issues[0]?.path, 'email');
}

// ─── 4. PasswordError ────────────────────────────────────────
console.log('\n── 4. PasswordError ──');

{
  const { res } = run(new PasswordError('TOO_SHORT', 'Password must be at least 8 characters'));
  expectEq('PasswordError → 400', res.statusCode, 400);
  expectEq('PasswordError → INVALID_PASSWORD', (res.body as { code: string }).code, 'INVALID_PASSWORD');
  const body = JSON.stringify(res.body);
  if (body.includes('at least 8 characters')) {
    fail('PasswordError leaks policy text', body);
  } else {
    pass('PasswordError does not leak policy detail');
  }
}

// ─── 5. TokenError ───────────────────────────────────────────
console.log('\n── 5. TokenError ──');

{
  const { res } = run(new TokenError('RANDOM_FAILED', 'CSPRNG unavailable'));
  expectEq('TokenError → 500', res.statusCode, 500);
  expectEq('TokenError → generic body', (res.body as { error: string }).error, 'Internal server error');
  expectEq('TokenError does not leak "CSPRNG"', JSON.stringify(res.body).includes('CSPRNG'), false);
}

// ─── 6. EmailError ───────────────────────────────────────────
console.log('\n── 6. EmailError ──');

{
  const { res } = run(new EmailError('SEND_FAILED', 'All email providers failed: brevo:554 quota'));
  expectEq('EmailError → 500', res.statusCode, 500);
  const body = JSON.stringify(res.body);
  if (body.includes('brevo') || body.includes('quota')) {
    fail('EmailError leaks provider details', body);
  } else {
    pass('EmailError does not leak provider/SMTP details');
  }
}

// ─── 7. Prisma codes ─────────────────────────────────────────
console.log('\n── 7. Prisma known errors ──');

{
  const p2002 = Object.assign(new Error('Unique constraint failed on email'), { code: 'P2002' });
  const { res } = run(p2002);
  expectEq('P2002 → 409', res.statusCode, 409);
  expectEq('P2002 → DUPLICATE_ENTRY', (res.body as { code: string }).code, 'DUPLICATE_ENTRY');
  expectEq('P2002 does not leak field name', JSON.stringify(res.body).includes('email'), false);
}

{
  const p2025 = Object.assign(new Error('Record not found'), { code: 'P2025' });
  const { res } = run(p2025);
  expectEq('P2025 → 404', res.statusCode, 404);
  expectEq('P2025 → NOT_FOUND', (res.body as { code: string }).code, 'NOT_FOUND');
}

{
  // Other Prisma codes (P1001 connection, etc.) fall through to 500.
  const p1001 = Object.assign(new Error('Cannot reach database'), { code: 'P1001' });
  const { res } = run(p1001);
  expectEq('other Prisma code → 500', res.statusCode, 500);
}

// ─── 8. Malformed JSON SyntaxError ───────────────────────────
console.log('\n── 8. Malformed JSON body ──');

{
  const syntaxErr = Object.assign(new SyntaxError('Unexpected token in JSON'), {
    type: 'entity.parse.failed',
    status: 400,
  });
  const { res } = run(syntaxErr);
  expectEq('malformed JSON → 400', res.statusCode, 400);
  expectEq('malformed JSON → INVALID_JSON', (res.body as { code: string }).code, 'INVALID_JSON');
}

{
  // Plain SyntaxError without the express.json() marker is not a body
  // parse error and should still fall to 500 — we don't want to blanket-
  // map every SyntaxError to a client error.
  const plainSyntax = new SyntaxError('something broke internally');
  const { res } = run(plainSyntax);
  expectEq('plain SyntaxError → 500', res.statusCode, 500);
}

// ─── 9. Stack never leaks ────────────────────────────────────
console.log('\n── 9. No stack leaks in response ──');

{
  const err = new Error('internal failure at /home/yamin/secret.js:42');
  const { res } = run(err);
  const body = JSON.stringify(res.body);
  if (
    body.includes('/home/') ||
    body.includes('.js:') ||
    body.includes('at ') ||
    body.includes('stack') ||
    body.includes('secret')
  ) {
    fail('response leaks stack or file paths', body);
  } else {
    pass('response contains no stack or file paths');
  }
}

// ─── 10. Server-side log DOES include detail ─────────────────
console.log('\n── 10. Server-side logging ──');

{
  const { logs } = run(new Error('database says hi'));
  const joined = logs.join('\n');
  expectEq('log includes error name', joined.includes('Error'), true);
  expectEq('log includes error message (for us)', joined.includes('database says hi'), true);
}

{
  const { logs } = run(new JwtError('CONFIG', 'JWT_ACCESS_SECRET missing or short'));
  expectEq('CONFIG error logged server-side', logs.join('\n').includes('JWT_ACCESS_SECRET'), true);
}

// ─── 11. headersSent → no double-response ────────────────────
console.log('\n── 11. headersSent guard ──');

{
  const res = new FakeRes();
  res.headersSent = true;
  const orig = console.error;
  console.error = () => {};
  try {
    errorHandler(new Error('after stream'), req, asRes(res), noop);
  } finally {
    console.error = orig;
  }
  expectEq('headersSent → no status written', res.statusCode, 0);
  expectEq('headersSent → no body written', res.body, undefined);
}

console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
