import 'dotenv/config';
import type { Request, Response, NextFunction } from 'express';
import { requireVerified } from './requireVerified.js';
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
  user: AccessTokenPayload | undefined
): { res: FakeRes; nextCalled: boolean } => {
  const req: FakeReq = user ? { user } : {};
  const res = new FakeRes();
  let nextCalled = false;
  requireVerified(asReq(req), asRes(res), (() => { nextCalled = true; }) as NextFunction);
  return { res, nextCalled };
};

const u = (emailVerified: boolean, role: 'USER' | 'SCHOLAR' = 'USER'): AccessTokenPayload => ({
  sub: 'u_1', role, emailVerified,
});

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

console.log('\n══════════════════════════════════════════════════════════');
console.log(' requireVerified adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

// ─── 1. Missing req.user ─────────────────────────────────────
console.log('── 1. Missing req.user ──');
{
  const { res, nextCalled } = run(undefined);
  expectEq('no req.user → 401', res.statusCode, 401);
  expectEq('no req.user → MISSING_TOKEN', (res.body as { code?: string }).code, 'MISSING_TOKEN');
  expectEq('no req.user → next not called', nextCalled, false);
}

// ─── 2. Happy path ───────────────────────────────────────────
console.log('\n── 2. Happy path ──');
{
  const { res, nextCalled } = run(u(true));
  expectEq('verified USER → next called', nextCalled, true);
  expectEq('verified USER → no response written', res.statusCode, 0);
}
{
  const { nextCalled } = run(u(true, 'SCHOLAR'));
  expectEq('verified SCHOLAR → next called', nextCalled, true);
}

// ─── 3. Unverified rejection ─────────────────────────────────
console.log('\n── 3. Unverified rejection ──');
{
  const { res, nextCalled } = run(u(false));
  expectEq('unverified → 403', res.statusCode, 403);
  expectEq('unverified → EMAIL_NOT_VERIFIED', (res.body as { code?: string }).code, 'EMAIL_NOT_VERIFIED');
  expectEq('unverified → next not called', nextCalled, false);
}
{
  const { res } = run(u(false, 'SCHOLAR'));
  expectEq('unverified SCHOLAR also blocked', res.statusCode, 403);
}

// ─── 4. Strict boolean check (no truthy coercion) ────────────
console.log('\n── 4. Strict boolean ──');
{
  const sneaky = { sub: 'u', role: 'USER' as const, emailVerified: 'true' as unknown as boolean };
  const { res } = run(sneaky);
  expectEq('string "true" rejected (no truthy coercion)', res.statusCode, 403);
}
{
  const sneaky = { sub: 'u', role: 'USER' as const, emailVerified: 1 as unknown as boolean };
  const { res } = run(sneaky);
  expectEq('number 1 rejected (no truthy coercion)', res.statusCode, 403);
}

// ─── 5. Response shape ───────────────────────────────────────
console.log('\n── 5. Response shape ──');
{
  const { res } = run(u(false));
  const body = res.body as { error?: string; code?: string };
  expectEq('has error field', typeof body.error, 'string');
  expectEq('has code field', typeof body.code, 'string');
}

console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
