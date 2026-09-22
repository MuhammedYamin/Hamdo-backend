import 'dotenv/config';
import jwt from 'jsonwebtoken';
import {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  JwtError,
} from './jwt.js';

// ═══════════════════════════════════════════════════════════════
// Mini harness — accumulates failures, exits non-zero if any.
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;

const fmt = (n: number): string => n.toString().padStart(2, '0');

const pass = (label: string): void => {
  passed++;
  console.log(`[${fmt(passed + failed)}] PASS  ${label}`);
};

const fail = (label: string, detail: string): void => {
  failed++;
  console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`);
};

const expectOk = (label: string, fn: () => void): void => {
  try {
    fn();
    pass(label);
  } catch (err) {
    fail(label, `expected success, got ${(err as Error).name}: ${(err as Error).message}`);
  }
};

const expectErr = (
  label: string,
  fn: () => void,
  code?: JwtError['code']
): void => {
  try {
    fn();
    fail(label, 'expected throw, got none');
  } catch (err) {
    if (!(err instanceof JwtError)) {
      fail(
        label,
        `wrong error class — expected JwtError, got ${(err as Error).name}: ${(err as Error).message}`
      );
      return;
    }
    if (code && err.code !== code) {
      fail(label, `expected code ${code}, got ${err.code}`);
      return;
    }
    pass(label);
  }
};

const b64url = (input: object | string): string =>
  Buffer.from(typeof input === 'string' ? input : JSON.stringify(input)).toString(
    'base64url'
  );

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET as string;
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET as string;

if (!ACCESS_SECRET || !REFRESH_SECRET) {
  console.error('Missing JWT secrets in .env — aborting.');
  process.exit(1);
}

// Hand-crafted signer that lets us violate every rule (for the attacker tests).
const evilSign = (
  payload: object,
  secret: string,
  opts: jwt.SignOptions = {}
): string =>
  jwt.sign(payload, secret, {
    algorithm: 'HS256',
    issuer: 'hamdoo-api',
    audience: 'hamdoo-clients',
    expiresIn: '5m',
    ...opts,
  });

const goodAccess = (): string =>
  signAccessToken({ sub: 'user_abc', role: 'USER', emailVerified: true });

const goodRefresh = (): string =>
  signRefreshToken({ sub: 'user_abc', jti: 'jti_001' });

console.log('\n══════════════════════════════════════════════════════════');
console.log(' jwt.ts adversarial suite — production-grade');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────
// Section 1 — happy path (the tests pass only if legitimate tokens work)
// ─────────────────────────────────────────────
console.log('── 1. Happy path ──');

expectOk('access: round-trip preserves sub', () => {
  const d = verifyAccessToken(goodAccess());
  if (d.sub !== 'user_abc') throw new Error('sub mismatch');
});
expectOk('access: round-trip preserves role=USER', () => {
  const d = verifyAccessToken(goodAccess());
  if (d.role !== 'USER') throw new Error('role mismatch');
});
expectOk('access: round-trip preserves emailVerified=true', () => {
  const d = verifyAccessToken(goodAccess());
  if (d.emailVerified !== true) throw new Error('emailVerified mismatch');
});
expectOk('access: SCHOLAR role accepted', () => {
  const t = signAccessToken({ sub: 'u', role: 'SCHOLAR', emailVerified: false });
  const d = verifyAccessToken(t);
  if (d.role !== 'SCHOLAR') throw new Error('role mismatch');
});
expectOk('access: emailVerified=false preserved (not coerced)', () => {
  const t = signAccessToken({ sub: 'u', role: 'USER', emailVerified: false });
  const d = verifyAccessToken(t);
  if (d.emailVerified !== false) throw new Error('coercion detected');
});
expectOk('refresh: round-trip preserves sub + jti', () => {
  const d = verifyRefreshToken(goodRefresh());
  if (d.sub !== 'user_abc' || d.jti !== 'jti_001') throw new Error('claim mismatch');
});

// ─────────────────────────────────────────────
// Section 2 — cross-token attacks
// ─────────────────────────────────────────────
console.log('\n── 2. Cross-token confusion ──');

expectErr('refresh token rejected by verifyAccessToken', () => {
  verifyAccessToken(goodRefresh());
});
expectErr('access token rejected by verifyRefreshToken', () => {
  verifyRefreshToken(goodAccess());
});
expectErr('access-signed-with-refresh-secret rejected', () => {
  const t = evilSign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    REFRESH_SECRET
  );
  verifyAccessToken(t);
});
expectErr('refresh-signed-with-access-secret rejected', () => {
  const t = evilSign({ sub: 'u', typ: 'refresh' }, ACCESS_SECRET, {
    jwtid: 'j1',
  });
  verifyRefreshToken(t);
});

// ─────────────────────────────────────────────
// Section 3 — algorithm attacks
// ─────────────────────────────────────────────
console.log('\n── 3. Algorithm attacks ──');

expectErr('alg:none token rejected (CVE-2015-9235 class)', () => {
  const header = b64url({ alg: 'none', typ: 'JWT' });
  const payload = b64url({
    sub: 'attacker',
    role: 'SCHOLAR',
    emailVerified: true,
    typ: 'access',
    iss: 'hamdoo-api',
    aud: 'hamdoo-clients',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  // alg:none tokens have an empty signature segment (trailing dot)
  verifyAccessToken(`${header}.${payload}.`);
}, 'INVALID');

expectErr('RS256 header with HS256 secret rejected (key-confusion)', () => {
  const header = b64url({ alg: 'RS256', typ: 'JWT' });
  const payload = b64url({
    sub: 'attacker',
    role: 'SCHOLAR',
    emailVerified: true,
    typ: 'access',
    iss: 'hamdoo-api',
    aud: 'hamdoo-clients',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  verifyAccessToken(`${header}.${payload}.fakeSig`);
}, 'INVALID');

// ─────────────────────────────────────────────
// Section 4 — signature attacks
// ─────────────────────────────────────────────
console.log('\n── 4. Signature attacks ──');

expectErr('tampered payload rejected (role escalation)', () => {
  const parts = goodAccess().split('.');
  const payloadJson = JSON.parse(
    Buffer.from(parts[1] as string, 'base64url').toString()
  ) as Record<string, unknown>;
  payloadJson.role = 'SCHOLAR';
  const forged = `${parts[0]}.${b64url(payloadJson)}.${parts[2]}`;
  verifyAccessToken(forged);
}, 'INVALID');

expectErr('truncated signature rejected', () => {
  const t = goodAccess();
  verifyAccessToken(t.slice(0, -4));
}, 'INVALID');

expectErr('empty signature segment rejected', () => {
  const parts = goodAccess().split('.');
  verifyAccessToken(`${parts[0]}.${parts[1]}.`);
}, 'INVALID');

expectErr('token signed with random 64-char secret rejected', () => {
  const t = evilSign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    'a'.repeat(64)
  );
  verifyAccessToken(t);
}, 'INVALID');

// ─────────────────────────────────────────────
// Section 5 — claim injection (access)
// ─────────────────────────────────────────────
console.log('\n── 5. Claim injection — access ──');

const accessWith = (over: Record<string, unknown>): string =>
  evilSign(
    {
      sub: 'u',
      role: 'USER',
      emailVerified: true,
      typ: 'access',
      ...over,
    },
    ACCESS_SECRET
  );

expectErr('missing typ rejected', () => {
  const t = evilSign(
    { sub: 'u', role: 'USER', emailVerified: true },
    ACCESS_SECRET
  );
  verifyAccessToken(t);
}, 'WRONG_TYPE');

expectErr('typ:"refresh" on access verify rejected', () => {
  verifyAccessToken(accessWith({ typ: 'refresh' }));
}, 'WRONG_TYPE');

expectErr('typ:"admin" rejected', () => {
  verifyAccessToken(accessWith({ typ: 'admin' }));
}, 'WRONG_TYPE');

expectErr('typ as number rejected', () => {
  verifyAccessToken(accessWith({ typ: 123 }));
}, 'WRONG_TYPE');

expectErr('missing sub rejected', () => {
  const t = evilSign({ role: 'USER', emailVerified: true, typ: 'access' }, ACCESS_SECRET);
  verifyAccessToken(t);
}, 'MALFORMED');

expectErr('empty sub rejected', () => {
  verifyAccessToken(accessWith({ sub: '' }));
}, 'MALFORMED');

expectErr('numeric sub rejected', () => {
  verifyAccessToken(accessWith({ sub: 123 }));
}, 'MALFORMED');

expectErr('null sub rejected', () => {
  verifyAccessToken(accessWith({ sub: null }));
}, 'MALFORMED');

expectErr('array sub rejected', () => {
  verifyAccessToken(accessWith({ sub: ['a', 'b'] }));
}, 'MALFORMED');

expectErr('role:"ADMIN" rejected (privilege escalation)', () => {
  verifyAccessToken(accessWith({ role: 'ADMIN' }));
}, 'MALFORMED');

expectErr('role:"user" (lowercase) rejected — case-sensitive', () => {
  verifyAccessToken(accessWith({ role: 'user' }));
}, 'MALFORMED');

expectErr('role as number rejected', () => {
  verifyAccessToken(accessWith({ role: 1 }));
}, 'MALFORMED');

expectErr('missing role rejected', () => {
  const t = evilSign({ sub: 'u', emailVerified: true, typ: 'access' }, ACCESS_SECRET);
  verifyAccessToken(t);
}, 'MALFORMED');

expectErr('emailVerified:"true" (string) rejected — no truthy coercion', () => {
  verifyAccessToken(accessWith({ emailVerified: 'true' }));
}, 'MALFORMED');

expectErr('emailVerified:1 (number) rejected', () => {
  verifyAccessToken(accessWith({ emailVerified: 1 }));
}, 'MALFORMED');

expectErr('missing emailVerified rejected', () => {
  const t = evilSign({ sub: 'u', role: 'USER', typ: 'access' }, ACCESS_SECRET);
  verifyAccessToken(t);
}, 'MALFORMED');

expectErr('missing exp claim rejected (defense in depth)', () => {
  const t = jwt.sign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    ACCESS_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', audience: 'hamdoo-clients' }
  );
  verifyAccessToken(t);
}, 'MALFORMED');

// ─────────────────────────────────────────────
// Section 6 — claim injection (refresh)
// ─────────────────────────────────────────────
console.log('\n── 6. Claim injection — refresh ──');

const refreshWith = (over: Record<string, unknown>): string =>
  evilSign({ sub: 'u', typ: 'refresh', ...over }, REFRESH_SECRET, {
    jwtid: 'j1',
  });

expectErr('missing jti rejected', () => {
  const t = jwt.sign(
    { sub: 'u', typ: 'refresh' },
    REFRESH_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', audience: 'hamdoo-clients', expiresIn: '5m' }
  );
  verifyRefreshToken(t);
}, 'MALFORMED');

expectErr('empty jti rejected', () => {
  const t = jwt.sign(
    { sub: 'u', typ: 'refresh', jti: '' },
    REFRESH_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', audience: 'hamdoo-clients', expiresIn: '5m' }
  );
  verifyRefreshToken(t);
}, 'MALFORMED');

expectErr('typ:"access" on refresh verify rejected', () => {
  verifyRefreshToken(
    evilSign({ sub: 'u', typ: 'access' }, REFRESH_SECRET, { jwtid: 'j1' })
  );
}, 'WRONG_TYPE');

expectErr('missing exp on refresh rejected', () => {
  const t = jwt.sign(
    { sub: 'u', typ: 'refresh', jti: 'j1' },
    REFRESH_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', audience: 'hamdoo-clients' }
  );
  verifyRefreshToken(t);
}, 'MALFORMED');

// Silence unused-warning while keeping helper available
void refreshWith;

// ─────────────────────────────────────────────
// Section 7 — issuer / audience
// ─────────────────────────────────────────────
console.log('\n── 7. Issuer / audience ──');

expectErr('wrong issuer rejected', () => {
  const t = jwt.sign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    ACCESS_SECRET,
    { algorithm: 'HS256', issuer: 'evil-api', audience: 'hamdoo-clients', expiresIn: '5m' }
  );
  verifyAccessToken(t);
}, 'INVALID');

expectErr('missing issuer rejected', () => {
  const t = jwt.sign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    ACCESS_SECRET,
    { algorithm: 'HS256', audience: 'hamdoo-clients', expiresIn: '5m' }
  );
  verifyAccessToken(t);
}, 'INVALID');

expectErr('wrong audience rejected', () => {
  const t = jwt.sign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    ACCESS_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', audience: 'other-app', expiresIn: '5m' }
  );
  verifyAccessToken(t);
}, 'INVALID');

expectErr('missing audience rejected', () => {
  const t = jwt.sign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    ACCESS_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', expiresIn: '5m' }
  );
  verifyAccessToken(t);
}, 'INVALID');

// ─────────────────────────────────────────────
// Section 8 — expiry
// ─────────────────────────────────────────────
console.log('\n── 8. Expiry ──');

expectErr('expired token surfaces as EXPIRED (not INVALID)', () => {
  const t = jwt.sign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    ACCESS_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', audience: 'hamdoo-clients', expiresIn: -10 }
  );
  verifyAccessToken(t);
}, 'EXPIRED');

expectErr('exp exactly now rejected', () => {
  const t = jwt.sign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access', exp: Math.floor(Date.now() / 1000) },
    ACCESS_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', audience: 'hamdoo-clients', noTimestamp: true }
  );
  verifyAccessToken(t);
}, 'EXPIRED');

expectOk('far-future exp accepted (not over-eager)', () => {
  const t = jwt.sign(
    { sub: 'u', role: 'USER', emailVerified: true, typ: 'access' },
    ACCESS_SECRET,
    { algorithm: 'HS256', issuer: 'hamdoo-api', audience: 'hamdoo-clients', expiresIn: '3650d' }
  );
  verifyAccessToken(t);
});

// ─────────────────────────────────────────────
// Section 9 — malformed input (fuzz-ish)
// ─────────────────────────────────────────────
console.log('\n── 9. Malformed input ──');

expectErr('empty string rejected', () => {
  verifyAccessToken('');
}, 'INVALID');

expectErr('"null" string rejected', () => {
  verifyAccessToken('null');
}, 'INVALID');

expectErr('random garbage rejected', () => {
  verifyAccessToken('not-a-jwt-at-all');
}, 'INVALID');

expectErr('single-part token rejected', () => {
  verifyAccessToken('onlyonepart');
}, 'INVALID');

expectErr('two-part token rejected', () => {
  verifyAccessToken('part1.part2');
}, 'INVALID');

expectErr('four-part token rejected', () => {
  verifyAccessToken('a.b.c.d');
}, 'INVALID');

expectErr('valid base64 header but non-JSON payload rejected', () => {
  const header = b64url({ alg: 'HS256', typ: 'JWT' });
  const bad = Buffer.from('this is not json').toString('base64url');
  verifyAccessToken(`${header}.${bad}.sig`);
}, 'INVALID');

expectErr('whitespace-padded token rejected', () => {
  verifyAccessToken(`  ${goodAccess()}  `);
}, 'INVALID');

expectErr('oversized token rejected before parse (DoS guard)', () => {
  verifyAccessToken('a'.repeat(5000));
}, 'INVALID');

// ─────────────────────────────────────────────
// Section 10 — env / config guard
// ─────────────────────────────────────────────
console.log('\n── 10. Config guard ──');

const realAccess = process.env.JWT_ACCESS_SECRET;
const realRefresh = process.env.JWT_REFRESH_SECRET;

expectErr('missing JWT_ACCESS_SECRET → CONFIG error', () => {
  delete process.env.JWT_ACCESS_SECRET;
  try {
    signAccessToken({ sub: 'u', role: 'USER', emailVerified: true });
  } finally {
    process.env.JWT_ACCESS_SECRET = realAccess;
  }
}, 'CONFIG');

expectErr('short JWT_ACCESS_SECRET (<32 chars) → CONFIG error', () => {
  process.env.JWT_ACCESS_SECRET = 'short';
  try {
    signAccessToken({ sub: 'u', role: 'USER', emailVerified: true });
  } finally {
    process.env.JWT_ACCESS_SECRET = realAccess;
  }
}, 'CONFIG');

expectErr('missing JWT_REFRESH_SECRET → CONFIG error', () => {
  delete process.env.JWT_REFRESH_SECRET;
  try {
    signRefreshToken({ sub: 'u', jti: 'j' });
  } finally {
    process.env.JWT_REFRESH_SECRET = realRefresh;
  }
}, 'CONFIG');

expectErr('short JWT_REFRESH_SECRET (<32 chars) → CONFIG error', () => {
  process.env.JWT_REFRESH_SECRET = 'tiny';
  try {
    signRefreshToken({ sub: 'u', jti: 'j' });
  } finally {
    process.env.JWT_REFRESH_SECRET = realRefresh;
  }
}, 'CONFIG');

// ─────────────────────────────────────────────
// Report
// ─────────────────────────────────────────────
console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
