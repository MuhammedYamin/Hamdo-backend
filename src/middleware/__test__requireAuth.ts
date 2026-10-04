import 'dotenv/config';
import type { Request, Response, NextFunction } from 'express';
import { requireAuth } from './requireAuth.js';
import { signAccessToken, signRefreshToken } from '../utils/jwt.js';
import type { AccessTokenPayload } from '../utils/jwt.js';
import jwt from 'jsonwebtoken';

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

// ─────────────────────────────────────────────
// Minimal Express mocks
//
// Express's Request/Response types describe a huge object graph that we
// do not need for testing this middleware. We build the smallest shape
// the middleware actually touches, then cast. The casts are localized
// to this test file and never appear in production code.
// ─────────────────────────────────────────────

interface FakeReq {
  headers: Record<string, string | undefined>;
  user?: AccessTokenPayload;
}

class FakeRes {
  statusCode = 0;
  body: unknown = undefined;
  headers: Record<string, string> = {};

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  json(body: unknown): this {
    this.body = body;
    return this;
  }

  setHeader(name: string, value: string): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }
}

const asReq = (fake: FakeReq): Request => fake as unknown as Request;
const asRes = (fake: FakeRes): Response => fake as unknown as Response;

interface RunResult {
  res: FakeRes;
  nextCalled: boolean;
  req: FakeReq;
}

const run = (authHeader?: string): RunResult => {
  const req: FakeReq = { headers: {} };
  if (authHeader !== undefined) req.headers.authorization = authHeader;
  const res = new FakeRes();
  let nextCalled = false;
  const next: NextFunction = () => {
    nextCalled = true;
  };
  requireAuth(asReq(req), asRes(res), next);
  return { res, nextCalled, req };
};

// ─────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────

const validToken = signAccessToken({
  sub: 'user_abc123',
  role: 'USER',
  emailVerified: true,
});

const validScholarToken = signAccessToken({
  sub: 'scholar_xyz',
  role: 'SCHOLAR',
  emailVerified: true,
});

const unverifiedToken = signAccessToken({
  sub: 'user_unverified',
  role: 'USER',
  emailVerified: false,
});

const refreshToken = signRefreshToken({ sub: 'user_abc123', jti: 'jti_001' });

const expiredToken = jwt.sign(
  { sub: 'user_abc', role: 'USER', emailVerified: true, typ: 'access' },
  process.env.JWT_ACCESS_SECRET as string,
  {
    algorithm: 'HS256',
    issuer: 'hamdoo-api',
    audience: 'hamdoo-clients',
    expiresIn: -10,
  }
);

const tamperedToken = validToken.slice(0, -3) + 'AAA';

const wrongSecretToken = jwt.sign(
  { sub: 'user_abc', role: 'USER', emailVerified: true, typ: 'access' },
  'a'.repeat(64),
  {
    algorithm: 'HS256',
    issuer: 'hamdoo-api',
    audience: 'hamdoo-clients',
    expiresIn: '5m',
  }
);

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

console.log('\n══════════════════════════════════════════════════════════');
console.log(' requireAuth adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────
console.log('── 1. Header parsing — missing and malformed ──');

{
  const { res, nextCalled } = run();
  expectEq('no header → 401', res.statusCode, 401);
  expectEq('no header → MISSING_TOKEN', (res.body as { code?: string }).code, 'MISSING_TOKEN');
  expectEq('no header → next not called', nextCalled, false);
  expectEq('no header → WWW-Authenticate set', res.headers['www-authenticate'], 'Bearer realm="hamdoo"');
}

{
  const { res } = run('');
  expectEq('empty header → MISSING_TOKEN', (res.body as { code?: string }).code, 'MISSING_TOKEN');
}

{
  const { res } = run('Basic dXNlcjpwYXNz');
  expectEq('Basic auth scheme rejected', (res.body as { code?: string }).code, 'MALFORMED_HEADER');
}

{
  const { res } = run('Token abc123');
  expectEq('unknown scheme rejected', (res.body as { code?: string }).code, 'MALFORMED_HEADER');
}

{
  const { res } = run('Bearer');
  expectEq('"Bearer" alone rejected', (res.body as { code?: string }).code, 'MALFORMED_HEADER');
}

{
  const { res } = run('Bearer   ');
  expectEq('"Bearer" with only spaces rejected', (res.body as { code?: string }).code, 'MALFORMED_HEADER');
}

{
  const { res } = run(`${validToken}`);
  expectEq('token without Bearer prefix rejected', (res.body as { code?: string }).code, 'MALFORMED_HEADER');
}

{
  const { res } = run(`Bearer ${validToken} trailing`);
  expectEq('trailing word after token rejected', (res.body as { code?: string }).code, 'MALFORMED_HEADER');
}

{
  const { res } = run(`Bearer  ${validToken}`);
  expectEq('multiple spaces after Bearer still accepted', res.statusCode, 0); // status 0 = middleware didn't respond
}

{
  const { res, nextCalled } = run(`bearer ${validToken}`);
  expectEq('lowercase "bearer" accepted (RFC 7235)', nextCalled, true);
  expectEq('lowercase bearer → no error response', res.statusCode, 0);
}

{
  const { nextCalled } = run(`BEARER ${validToken}`);
  expectEq('uppercase "BEARER" accepted', nextCalled, true);
}

// ─────────────────────────────────────────────
console.log('\n── 2. Token verification — attacks ──');

{
  const { res, nextCalled } = run(`Bearer ${expiredToken}`);
  expectEq('expired → 401', res.statusCode, 401);
  expectEq('expired → TOKEN_EXPIRED code', (res.body as { code?: string }).code, 'TOKEN_EXPIRED');
  expectEq('expired → next not called', nextCalled, false);
}

{
  const { res } = run(`Bearer ${tamperedToken}`);
  expectEq('tampered → 401', res.statusCode, 401);
  expectEq('tampered → INVALID_TOKEN', (res.body as { code?: string }).code, 'INVALID_TOKEN');
}

{
  const { res } = run(`Bearer ${wrongSecretToken}`);
  expectEq('wrong-secret signed → INVALID_TOKEN', (res.body as { code?: string }).code, 'INVALID_TOKEN');
}

{
  const { res } = run(`Bearer ${refreshToken}`);
  expectEq('refresh token in Authorization → 401', res.statusCode, 401);
  expectEq('refresh token rejected (cross-type)', (res.body as { code?: string }).code, 'INVALID_TOKEN');
}

{
  const { res } = run(`Bearer not.a.jwt`);
  expectEq('garbage token → INVALID_TOKEN', (res.body as { code?: string }).code, 'INVALID_TOKEN');
}

{
  const { res } = run(`Bearer ${'a'.repeat(5000)}`);
  expectEq('oversized token → INVALID_TOKEN (length guard)', (res.body as { code?: string }).code, 'INVALID_TOKEN');
}

// ─────────────────────────────────────────────
console.log('\n── 3. Success path — req.user populated ──');

{
  const { res, nextCalled, req } = run(`Bearer ${validToken}`);
  expectEq('valid token → next called', nextCalled, true);
  expectEq('valid token → no error response', res.statusCode, 0);
  expectEq('req.user.sub set', req.user?.sub, 'user_abc123');
  expectEq('req.user.role set', req.user?.role, 'USER');
  expectEq('req.user.emailVerified set', req.user?.emailVerified, true);
}

{
  const { req } = run(`Bearer ${validScholarToken}`);
  expectEq('SCHOLAR role preserved', req.user?.role, 'SCHOLAR');
  expectEq('SCHOLAR sub preserved', req.user?.sub, 'scholar_xyz');
}

{
  const { req } = run(`Bearer ${unverifiedToken}`);
  expectEq('unverified user authenticated (auth ≠ verified)', req.user?.emailVerified, false);
  expectEq('unverified user still gets sub', req.user?.sub, 'user_unverified');
}

// ─────────────────────────────────────────────
console.log('\n── 4. req.user is overwritten, not merged ──');

{
  // Simulate a previous middleware having set req.user to something bogus.
  const req: FakeReq = {
    headers: { authorization: `Bearer ${validToken}` },
    user: { sub: 'attacker', role: 'SCHOLAR', emailVerified: true },
  };
  const res = new FakeRes();
  let nextCalled = false;
  requireAuth(asReq(req), asRes(res), () => { nextCalled = true; });
  expectEq('existing req.user overwritten by verified claims', req.user?.sub, 'user_abc123');
  expectEq('existing req.user role overwritten', req.user?.role, 'USER');
  expectEq('next called after overwrite', nextCalled, true);
}

// ─────────────────────────────────────────────
console.log('\n── 5. Response does not leak details ──');

{
  const { res } = run(`Bearer ${tamperedToken}`);
  const body = JSON.stringify(res.body);
  if (body.includes('signature') || body.includes('verif') || body.includes('jwt') || body.includes('JWT')) {
    fail('error body contains internal detail', body);
  } else {
    pass('error body has no internal details (signature/verify/jwt)');
  }
}

{
  const { res } = run(`Bearer ${tamperedToken}`);
  const body = JSON.stringify(res.body);
  if (body.includes(tamperedToken.slice(0, 10))) {
    fail('error body echoes part of the token', body);
  } else {
    pass('error body does not echo the token');
  }
}

{
  const { res } = run(`Bearer ${expiredToken}`);
  const body = JSON.stringify(res.body);
  if (body.includes(expiredToken.slice(0, 10))) {
    fail('expired response echoes token', body);
  } else {
    pass('expired response does not echo token');
  }
}

// ─────────────────────────────────────────────
console.log('\n── 6. WWW-Authenticate header set on every 401 ──');

{
  const { res } = run();
  expectEq('missing token → WWW-Authenticate', res.headers['www-authenticate'] !== undefined, true);
}
{
  const { res } = run('Basic x');
  expectEq('malformed header → WWW-Authenticate', res.headers['www-authenticate'] !== undefined, true);
}
{
  const { res } = run(`Bearer ${expiredToken}`);
  expectEq('expired → WWW-Authenticate', res.headers['www-authenticate'] !== undefined, true);
}
{
  const { res } = run(`Bearer ${tamperedToken}`);
  expectEq('invalid → WWW-Authenticate', res.headers['www-authenticate'] !== undefined, true);
}

// ─────────────────────────────────────────────
console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
