import 'dotenv/config';
import type { Request, Response, NextFunction } from 'express';
import { requireRole } from './requireRole.js';
import type { AccessTokenPayload } from '../utils/jwt.js';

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

interface FakeReq { user?: AccessTokenPayload; }

class FakeRes {
  statusCode = 0;
  body: unknown = undefined;
  status(c: number): this { this.statusCode = c; return this; }
  json(b: unknown): this { this.body = b; return this; }
}

const asReq = (f: FakeReq): Request => f as unknown as Request;
const asRes = (f: FakeRes): Response => f as unknown as Response;

const run = (
  user: AccessTokenPayload | undefined,
  ...allowed: Array<'USER' | 'SCHOLAR'>
): { res: FakeRes; nextCalled: boolean } => {
  const req: FakeReq = user ? { user } : {};
  const res = new FakeRes();
  let nextCalled = false;
  const mw = requireRole(...allowed);
  mw(asReq(req), asRes(res), (() => { nextCalled = true; }) as NextFunction);
  return { res, nextCalled };
};

const user = (role: 'USER' | 'SCHOLAR'): AccessTokenPayload => ({
  sub: 'u_1', role, emailVerified: true,
});

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

console.log('\n══════════════════════════════════════════════════════════');
console.log(' requireRole adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

// ─── 1. Missing req.user ─────────────────────────────────────
console.log('── 1. Missing req.user ──');
{
  const { res, nextCalled } = run(undefined, 'USER');
  expectEq('no req.user → 401', res.statusCode, 401);
  expectEq('no req.user → MISSING_TOKEN', (res.body as { code?: string }).code, 'MISSING_TOKEN');
  expectEq('no req.user → next not called', nextCalled, false);
}

// ─── 2. Happy path ───────────────────────────────────────────
console.log('\n── 2. Happy path ──');
{
  const { res, nextCalled } = run(user('USER'), 'USER');
  expectEq('USER allowed when USER required', nextCalled, true);
  expectEq('no response written on success', res.statusCode, 0);
}
{
  const { nextCalled } = run(user('SCHOLAR'), 'SCHOLAR');
  expectEq('SCHOLAR allowed when SCHOLAR required', nextCalled, true);
}
{
  const { nextCalled } = run(user('SCHOLAR'), 'USER', 'SCHOLAR');
  expectEq('SCHOLAR allowed in multi-role list', nextCalled, true);
}
{
  const { nextCalled } = run(user('USER'), 'USER', 'SCHOLAR');
  expectEq('USER allowed in multi-role list', nextCalled, true);
}

// ─── 3. Rejections ───────────────────────────────────────────
console.log('\n── 3. Rejections ──');
{
  const { res, nextCalled } = run(user('USER'), 'SCHOLAR');
  expectEq('USER blocked from SCHOLAR route', res.statusCode, 403);
  expectEq('USER blocked → INSUFFICIENT_ROLE', (res.body as { code?: string }).code, 'INSUFFICIENT_ROLE');
  expectEq('USER blocked → next not called', nextCalled, false);
}
{
  const { res } = run(user('SCHOLAR'), 'USER');
  expectEq('SCHOLAR blocked from USER-only route', res.statusCode, 403);
}
{
  const { res } = run(user('USER'), 'SCHOLAR');
  const body = JSON.stringify(res.body);
  if (body.includes('USER') || body.includes('SCHOLAR')) {
    fail('error body leaks roles', body);
  } else {
    pass('error body does not leak user roles');
  }
}

// ─── 4. Empty allow list denies everyone ─────────────────────
console.log('\n── 4. Empty allow list ──');
{
  const { res, nextCalled } = run(user('USER'));
  expectEq('empty allow list → 403', res.statusCode, 403);
  expectEq('empty allow list → next not called', nextCalled, false);
}

// ─── 5. Role is case-sensitive ───────────────────────────────
console.log('\n── 5. Case sensitivity ──');
{
  const lower = { sub: 'u', role: 'user' as unknown as 'USER', emailVerified: true };
  const { res } = run(lower, 'USER');
  expectEq('lowercase "user" rejected', res.statusCode, 403);
}

console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
