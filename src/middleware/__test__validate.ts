import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validate } from './validate.js';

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

interface FakeReq { body: unknown; }

class FakeRes {
  statusCode = 0;
  body: unknown = undefined;
  status(c: number): this { this.statusCode = c; return this; }
  json(b: unknown): this { this.body = b; return this; }
}

const asReq = (f: FakeReq): Request => f as unknown as Request;
const asRes = (f: FakeRes): Response => f as unknown as Response;

const run = <T>(schema: z.ZodType<T>, body: unknown): { res: FakeRes; nextCalled: boolean; req: FakeReq } => {
  const req: FakeReq = { body };
  const res = new FakeRes();
  let nextCalled = false;
  const mw = validate(schema);
  mw(asReq(req), asRes(res), (() => { nextCalled = true; }) as NextFunction);
  return { res, nextCalled, req };
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

console.log('\n══════════════════════════════════════════════════════════');
console.log(' validate adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

// ─── 1. Happy path ────────────────────────────────────────────
console.log('── 1. Happy path ──');

const simple = z.object({ name: z.string().min(1), age: z.number().int() });

{
  const { res, nextCalled, req } = run(simple, { name: 'Yamin', age: 30 });
  expectEq('valid body → next called', nextCalled, true);
  expectEq('valid body → no response', res.statusCode, 0);
  expectEq('req.body replaced with parsed output', (req.body as { name: string }).name, 'Yamin');
  expectEq('req.body age preserved', (req.body as { age: number }).age, 30);
}

// ─── 2. Transforms applied (critical) ─────────────────────────
console.log('\n── 2. Transforms applied ──');

const withTransform = z.object({
  email: z.string().trim().toLowerCase(),
  count: z.string().transform((v) => Number(v)),
});

{
  const { req } = run(withTransform, { email: '  Foo@Bar.com  ', count: '42' });
  expectEq('email trimmed + lowercased downstream', (req.body as { email: string }).email, 'foo@bar.com');
  expectEq('count coerced to number downstream', (req.body as { count: number }).count, 42);
  expectEq('count is number, not string', typeof (req.body as { count: unknown }).count, 'number');
}

// ─── 3. Unknown fields stripped ───────────────────────────────
console.log('\n── 3. Unknown fields stripped ──');

const strictLike = z.object({ email: z.string() });

{
  const { req } = run(strictLike, {
    email: 'a@b.com',
    role: 'ADMIN',
    isAdmin: true,
    nested: { evil: 'x' },
  });
  const b = req.body as Record<string, unknown>;
  expectEq('unknown field "role" not in output', 'role' in b, false);
  expectEq('unknown field "isAdmin" not in output', 'isAdmin' in b, false);
  expectEq('unknown field "nested" not in output', 'nested' in b, false);
  expectEq('only known field survives', 'email' in b && Object.keys(b).length === 1, true);
}

// ─── 4. Validation errors ─────────────────────────────────────
console.log('\n── 4. Validation errors ──');

{
  const { res, nextCalled } = run(simple, { name: '', age: 30 });
  expectEq('invalid → 400', res.statusCode, 400);
  expectEq('invalid → code VALIDATION_ERROR', (res.body as { code?: string }).code, 'VALIDATION_ERROR');
  expectEq('invalid → next not called', nextCalled, false);
  expectEq('invalid → error field present', (res.body as { error?: string }).error, 'Validation failed');
}

{
  const { res } = run(simple, { name: '', age: 'not-a-number' });
  const issues = (res.body as { issues: Array<{ path: string; message: string }> }).issues;
  expectEq('two issues reported', issues.length, 2);
  expectEq('first issue path', issues[0]?.path, 'name');
  expectEq('second issue path', issues[1]?.path, 'age');
}

// ─── 5. Nested path joining ───────────────────────────────────
console.log('\n── 5. Nested path joining ──');

const nested = z.object({
  user: z.object({
    profile: z.object({ age: z.number().min(18) }),
  }),
});

{
  const { res } = run(nested, { user: { profile: { age: 10 } } });
  const issues = (res.body as { issues: Array<{ path: string }> }).issues;
  expectEq('nested path joined with dot', issues[0]?.path, 'user.profile.age');
}

// ─── 6. Non-object body ───────────────────────────────────────
console.log('\n── 6. Non-object body ──');

{
  const { res, nextCalled } = run(simple, null);
  expectEq('null body → 400', res.statusCode, 400);
  expectEq('null body → next not called', nextCalled, false);
}
{
  const { res } = run(simple, []);
  expectEq('array body → 400', res.statusCode, 400);
}
{
  const { res } = run(simple, 'not-an-object');
  expectEq('string body → 400', res.statusCode, 400);
}
{
  const { res } = run(simple, 42);
  expectEq('number body → 400', res.statusCode, 400);
}
{
  const { res } = run(simple, undefined);
  expectEq('undefined body → 400', res.statusCode, 400);
}

// ─── 7. No internal details leaked ────────────────────────────
console.log('\n── 7. No internal details leaked ──');

{
  const { res } = run(simple, { name: 'ok', age: 'not-a-number' });
  const bodyStr = JSON.stringify(res.body);
  const leaks = [
    'invalid_type',
    'unrecognized_keys',
    'too_small',
    'too_big',
    'invalid_string',
    'invalid_enum_value',
  ].some((code) => bodyStr.includes(code));
  if (leaks) {
    fail('response leaks Zod internal code names', bodyStr);
  } else {
    pass('response does not leak Zod internal code names');
  }
}

{
  // The user's raw value must not be echoed back.
  const secretValue = 'super-secret-value-xyz';
  const { res } = run(simple, { name: 'ok', age: secretValue as unknown as number });
  const bodyStr = JSON.stringify(res.body);
  if (bodyStr.includes(secretValue)) {
    fail('response echoes raw user input', bodyStr);
  } else {
    pass('response does not echo raw user input');
  }
}

{
  const { res } = run(simple, { name: '', age: 5 });
  const issue = (res.body as { issues: Array<Record<string, unknown>> }).issues[0];
  const keys = issue ? Object.keys(issue) : [];
  expectEq('issue has exactly { path, message }', keys.sort().join(','), 'message,path');
}

// ─── 8. Empty schema ──────────────────────────────────────────
console.log('\n── 8. Empty schema ──');

const empty = z.object({});
{
  const { nextCalled, req } = run(empty, { attacker: 'field' });
  expectEq('empty schema accepts any object', nextCalled, true);
  expectEq('empty schema strips all fields', Object.keys(req.body as object).length, 0);
}

// ─── 9. Optional fields ───────────────────────────────────────
console.log('\n── 9. Optional fields ──');

const withOptional = z.object({
  name: z.string(),
  phone: z.string().optional(),
});

{
  const { nextCalled, req } = run(withOptional, { name: 'a' });
  expectEq('optional missing → accepted', nextCalled, true);
  expectEq('optional missing → key absent', 'phone' in (req.body as object), false);
}
{
  const { nextCalled, req } = run(withOptional, { name: 'a', phone: '+919876543210' });
  expectEq('optional present → accepted', nextCalled, true);
  expectEq('optional present → preserved', (req.body as { phone: string }).phone, '+919876543210');
}

// ─── 10. Multiple calls are independent ──────────────────────
console.log('\n── 10. Middleware reuse ──');

{
  const mw = validate(simple);
  const r1 = new FakeRes();
  let n1 = false;
  const req1: FakeReq = { body: { name: 'a', age: 1 } };
  mw(asReq(req1), asRes(r1), (() => { n1 = true; }) as NextFunction);

  const r2 = new FakeRes();
  let n2 = false;
  const req2: FakeReq = { body: { name: '', age: 1 } };
  mw(asReq(req2), asRes(r2), (() => { n2 = true; }) as NextFunction);

  expectEq('first call succeeded', n1, true);
  expectEq('second call failed', n2, false);
  expectEq('second call got 400', r2.statusCode, 400);
}

console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
