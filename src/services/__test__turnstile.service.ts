import 'dotenv/config';
import {
  verifyTurnstileToken,
  TurnstileError,
} from './turnstile.service.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;

const fmt = (n: number): string => n.toString().padStart(2, '0');
const pass = (label: string): void => { passed++; console.log(`[${fmt(passed + failed)}] PASS  ${label}`); };
const fail = (label: string, detail: string): void => { failed++; console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`); };

const expectOk = async (label: string, fn: () => Promise<void>): Promise<void> => {
  try { await fn(); pass(label); }
  catch (err) { fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`); }
};

const expectErr = async (
  label: string,
  fn: () => Promise<void>,
  code?: TurnstileError['code']
): Promise<void> => {
  try {
    await fn();
    fail(label, 'expected throw, got none');
  } catch (err) {
    if (!(err instanceof TurnstileError)) {
      fail(label, `wrong error class: ${(err as Error).name} — ${(err as Error).message}`);
      return;
    }
    if (code && err.code !== code) {
      fail(label, `expected code ${code}, got ${err.code} (${err.message})`);
      return;
    }
    pass(label);
  }
};

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

// ─────────────────────────────────────────────
// fetch mocking
//
// Replaces globalThis.fetch for the duration of one test. Restored in
// finally so a failing test cannot poison the next one.
// ─────────────────────────────────────────────

type FetchResponder = (url: string, init: RequestInit) => Promise<Response>;

const withMockedFetch = async (
  responder: FetchResponder,
  fn: () => Promise<void>
): Promise<{ calls: Array<{ url: string; init: RequestInit }> }> => {
  const original = globalThis.fetch;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return responder(String(url), init ?? {});
  }) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = original;
  }
  return { calls };
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// ═══════════════════════════════════════════════════════════════
// Config setup — set a test secret for the duration of the suite.
// (Your real .env already has one; we override to be sure.)
// ═══════════════════════════════════════════════════════════════

const ORIGINAL_SECRET = process.env.TURNSTILE_SECRET_KEY;
process.env.TURNSTILE_SECRET_KEY = 'test-secret-key-for-suite';

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' turnstile.service adversarial suite');
  console.log('══════════════════════════════════════════════════════════\n');

  // ─── 1. Happy path ──────────────────────────────────────────
  console.log('── 1. Happy path ──');
  {
    let capturedBody: Record<string, unknown> = {};
    const { calls } = await withMockedFetch(
      async (_url, init) => {
        capturedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse({ success: true, challenge_ts: '2026-01-01T00:00:00Z', hostname: 'hamdooapp.com' });
      },
      async () => {
        await expectOk('valid token → resolves', () =>
          verifyTurnstileToken('valid-token-abc123', '1.2.3.4')
        );
      }
    );
    expectEq('exactly one fetch call', calls.length, 1);
    expectEq('POST to siteverify', calls[0]?.init.method, 'POST');
    expectEq('sends secret', capturedBody['secret'], 'test-secret-key-for-suite');
    expectEq('sends token', capturedBody['response'], 'valid-token-abc123');
    expectEq('sends remoteip', capturedBody['remoteip'], '1.2.3.4');
  }

  {
    // remoteIp omitted → no remoteip key in body
    let capturedBody: Record<string, unknown> = {};
    await withMockedFetch(
      async (_url, init) => {
        capturedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse({ success: true });
      },
      async () => {
        await expectOk('valid token without remoteIp → resolves', () =>
          verifyTurnstileToken('valid-token-abc123')
        );
      }
    );
    expectEq('remoteip key absent when not provided', 'remoteip' in capturedBody, false);
  }

  // ─── 2. Failure from Cloudflare → REJECTED ──────────────────
  console.log('\n── 2. Cloudflare rejection ──');
  {
    await withMockedFetch(
      async () => jsonResponse({ success: false, 'error-codes': ['invalid-input-response'] }),
      async () => {
        await expectErr('invalid token → REJECTED', () =>
          verifyTurnstileToken('bad-token'), 'REJECTED');
      }
    );
  }
  {
    await withMockedFetch(
      async () => jsonResponse({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
      async () => {
        await expectErr('expired/reused token → REJECTED', () =>
          verifyTurnstileToken('expired-token'), 'REJECTED');
      }
    );
  }
  {
    await withMockedFetch(
      async () => jsonResponse({ success: false }),
      async () => {
        await expectErr('no error-codes → still REJECTED', () =>
          verifyTurnstileToken('bad'), 'REJECTED');
      }
    );
  }

  // ─── 3. Config error from Cloudflare → CONFIG ──────────────
  console.log('\n── 3. Cloudflare config errors ──');
  {
    await withMockedFetch(
      async () => jsonResponse({ success: false, 'error-codes': ['invalid-input-secret'] }),
      async () => {
        await expectErr('invalid secret → CONFIG (not REJECTED)', () =>
          verifyTurnstileToken('some-token'), 'CONFIG');
      }
    );
  }
  {
    await withMockedFetch(
      async () => jsonResponse({ success: false, 'error-codes': ['missing-input-secret'] }),
      async () => {
        await expectErr('missing secret → CONFIG', () =>
          verifyTurnstileToken('some-token'), 'CONFIG');
      }
    );
  }

  // ─── 4. Network errors ─────────────────────────────────────
  console.log('\n── 4. Network errors ──');
  {
    await withMockedFetch(
      async () => { throw new Error('ECONNREFUSED'); },
      async () => {
        await expectErr('network error → NETWORK', () =>
          verifyTurnstileToken('token'), 'NETWORK');
      }
    );
  }
  {
    await withMockedFetch(
      async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; },
      async () => {
        await expectErr('abort → TIMEOUT', () =>
          verifyTurnstileToken('token'), 'TIMEOUT');
      }
    );
  }
  {
    await withMockedFetch(
      async () => new Response('server error', { status: 500 }),
      async () => {
        await expectErr('HTTP 500 → NETWORK', () =>
          verifyTurnstileToken('token'), 'NETWORK');
      }
    );
  }
  {
    await withMockedFetch(
      async () => new Response('bad gateway', { status: 502 }),
      async () => {
        await expectErr('HTTP 502 → NETWORK', () =>
          verifyTurnstileToken('token'), 'NETWORK');
      }
    );
  }

  // ─── 5. Invalid response shape ─────────────────────────────
  console.log('\n── 5. Invalid response ──');
  {
    await withMockedFetch(
      async () => new Response('not json at all', { status: 200, headers: { 'Content-Type': 'text/plain' } }),
      async () => {
        await expectErr('non-JSON body → INVALID_RESPONSE', () =>
          verifyTurnstileToken('token'), 'INVALID_RESPONSE');
      }
    );
  }
  {
    await withMockedFetch(
      async () => jsonResponse({ challenge_ts: '2026-01-01' }), // no success field
      async () => {
        await expectErr('missing success field → INVALID_RESPONSE', () =>
          verifyTurnstileToken('token'), 'INVALID_RESPONSE');
      }
    );
  }
  {
    await withMockedFetch(
      async () => jsonResponse({ success: 'yes' }), // string, not boolean
      async () => {
        await expectErr('success as string → INVALID_RESPONSE', () =>
          verifyTurnstileToken('token'), 'INVALID_RESPONSE');
      }
    );
  }

  // ─── 6. Input validation (no fetch should happen) ──────────
  console.log('\n── 6. Input validation ──');
  {
    const { calls } = await withMockedFetch(
      async () => jsonResponse({ success: true }),
      async () => {
        await expectErr('empty token → REJECTED', () =>
          verifyTurnstileToken(''), 'REJECTED');
      }
    );
    expectEq('empty token → no fetch call', calls.length, 0);
  }
  {
    const { calls } = await withMockedFetch(
      async () => jsonResponse({ success: true }),
      async () => {
        await expectErr('non-string token → REJECTED', () =>
          verifyTurnstileToken(null as unknown as string), 'REJECTED');
      }
    );
    expectEq('null token → no fetch call', calls.length, 0);
  }
  {
    const oversized = 'x'.repeat(2049);
    const { calls } = await withMockedFetch(
      async () => jsonResponse({ success: true }),
      async () => {
        await expectErr('2049-char token → REJECTED', () =>
          verifyTurnstileToken(oversized), 'REJECTED');
      }
    );
    expectEq('oversized token → no fetch call', calls.length, 0);
  }
  {
    // Exactly 2048 is allowed (upper bound is inclusive)
    const max = 'x'.repeat(2048);
    await withMockedFetch(
      async () => jsonResponse({ success: true }),
      async () => {
        await expectOk('2048-char token → accepted by pre-check', () =>
          verifyTurnstileToken(max));
      }
    );
  }

  // ─── 7. Missing / short secret → CONFIG before fetch ───────
  console.log('\n── 7. Missing secret ──');
  {
    const saved = process.env.TURNSTILE_SECRET_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
    try {
      const { calls } = await withMockedFetch(
        async () => jsonResponse({ success: true }),
        async () => {
          await expectErr('missing secret → CONFIG', () =>
            verifyTurnstileToken('token'), 'CONFIG');
        }
      );
      expectEq('missing secret → no fetch call', calls.length, 0);
    } finally {
      process.env.TURNSTILE_SECRET_KEY = saved;
    }
  }
  {
    const saved = process.env.TURNSTILE_SECRET_KEY;
    process.env.TURNSTILE_SECRET_KEY = 'short';
    try {
      await withMockedFetch(
        async () => jsonResponse({ success: true }),
        async () => {
          await expectErr('short secret → CONFIG', () =>
            verifyTurnstileToken('token'), 'CONFIG');
        }
      );
    } finally {
      process.env.TURNSTILE_SECRET_KEY = saved;
    }
  }

  // ─── 8. No secret/token leakage in error messages ──────────
  console.log('\n── 8. Log hygiene ──');
  {
    const SECRET = 'test-secret-key-for-suite';
    const TOKEN = 'unique-token-marker-xyz-42';
    try {
      await withMockedFetch(
        async () => jsonResponse({ success: false, 'error-codes': ['invalid-input-response'] }),
        async () => {
          await verifyTurnstileToken(TOKEN);
        }
      );
      fail('expected throw', 'no throw');
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes(SECRET)) fail('error leaks secret', msg);
      else if (msg.includes(TOKEN)) fail('error leaks token', msg);
      else pass('error message contains neither secret nor token');
    }
  }

  // ─── 9. remoteip validation ────────────────────────────────
  console.log('\n── 9. remoteip handling ──');
  {
    let capturedBody: Record<string, unknown> = {};
    await withMockedFetch(
      async (_url, init) => {
        capturedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse({ success: true });
      },
      async () => {
        await verifyTurnstileToken('token', '');
      }
    );
    expectEq('empty remoteIp → not sent', 'remoteip' in capturedBody, false);
  }

  // ─── Report ─────────────────────────────────────────────────
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
  console.log('══════════════════════════════════════════════════════════\n');

  // restore env
  if (ORIGINAL_SECRET === undefined) delete process.env.TURNSTILE_SECRET_KEY;
  else process.env.TURNSTILE_SECRET_KEY = ORIGINAL_SECRET;

  process.exit(failed > 0 ? 1 : 0);
};

main().catch((err) => {
  console.error('Suite crashed:', err);
  process.exit(1);
});
