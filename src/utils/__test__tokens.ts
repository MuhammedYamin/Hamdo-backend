import {
  generateRandomToken,
  generateOTP,
  timingSafeEqual,
  TokenError,
  OTP_LENGTH,
} from './tokens.js';

// ═══════════════════════════════════════════════════════════════
// Harness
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

type TestFn = () => unknown;

const expectOk = (label: string, fn: TestFn): void => {
  try {
    fn();
    pass(label);
  } catch (err) {
    fail(
      label,
      `expected success, got ${(err as Error).name}: ${(err as Error).message}`
    );
  }
};

const expectErr = (
  label: string,
  fn: TestFn,
  code?: TokenError['code']
): void => {
  try {
    fn();
    fail(label, 'expected throw, got none');
  } catch (err) {
    if (!(err instanceof TokenError)) {
      fail(
        label,
        `wrong error class — expected TokenError, got ${(err as Error).name}: ${(err as Error).message}`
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

/**
 * Chi-square goodness-of-fit test. Lower = more uniform.
 * Thresholds for critical values (df = 9): p=0.001 → 27.88, p=0.0001 → 35.59.
 * We use 40 as a generous bar so the suite never flakes on a real CSPRNG.
 * If we ever exceed 40, it means measurable bias, not bad luck.
 */
const chiSquare = (observed: number[], expectedPerBucket: number): number => {
  let sum = 0;
  for (const o of observed) {
    const diff = o - expectedPerBucket;
    sum += (diff * diff) / expectedPerBucket;
  }
  return sum;
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

console.log('\n══════════════════════════════════════════════════════════');
console.log(' tokens.ts adversarial suite — production-grade');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────
console.log('── 1. Token format & shape ──');

expectOk('token is exactly 64 chars', () => {
  const t = generateRandomToken();
  if (t.length !== 64) throw new Error(`length ${t.length}`);
});

expectOk('token contains only lowercase hex chars', () => {
  const t = generateRandomToken();
  if (!/^[0-9a-f]+$/.test(t)) throw new Error(`bad chars: ${t}`);
});

expectOk('token matches strict 32-byte-hex regex', () => {
  const t = generateRandomToken();
  if (!/^[0-9a-f]{64}$/.test(t)) throw new Error(`regex mismatch: ${t}`);
});

expectOk('length is deterministic across 200 calls', () => {
  for (let i = 0; i < 200; i++) {
    if (generateRandomToken().length !== 64) {
      throw new Error(`call #${i} returned wrong length`);
    }
  }
});

// ─────────────────────────────────────────────
console.log('\n── 2. Token uniqueness & immediate non-repetition ──');

expectOk('1000 consecutive tokens are all unique', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const t = generateRandomToken();
    if (seen.has(t)) throw new Error(`collision at call #${i}: ${t}`);
    seen.add(t);
  }
});

expectOk('two back-to-back tokens differ (kills fixed-output bugs)', () => {
  const a = generateRandomToken();
  const b = generateRandomToken();
  if (a === b) throw new Error('identical tokens — generator is broken');
});

expectOk('first hex char is uniform (chi-square, 5000 draws, 16 buckets)', () => {
  const counts = new Array<number>(16).fill(0);
  const N = 5000;
  for (let i = 0; i < N; i++) {
    const c = generateRandomToken()[0] as string;
    const idx = parseInt(c, 16);
    counts[idx] = (counts[idx] as number) + 1;
  }
  const expected = N / 16;
  const chi = chiSquare(counts, expected);
  if (chi > 60) {
    throw new Error(`chi-square ${chi.toFixed(2)} exceeds threshold 60`);
  }
});

// ─────────────────────────────────────────────
console.log('\n── 3. OTP format ──');

expectOk('OTP is exactly 6 chars', () => {
  const o = generateOTP();
  if (o.length !== OTP_LENGTH) throw new Error(`length ${o.length}`);
});

expectOk('OTP contains only digits', () => {
  const o = generateOTP();
  if (!/^[0-9]+$/.test(o)) throw new Error(`bad chars: ${o}`);
});

expectOk('OTP matches strict 6-digit regex', () => {
  const o = generateOTP();
  if (!/^[0-9]{6}$/.test(o)) throw new Error(`regex mismatch: ${o}`);
});

expectOk('length is deterministic across 500 calls', () => {
  for (let i = 0; i < 500; i++) {
    if (generateOTP().length !== OTP_LENGTH) {
      throw new Error(`call #${i} returned wrong length`);
    }
  }
});

expectOk('leading zeros are preserved (not dropped by int conversion)', () => {
  // In 2000 draws, roughly 20% should start with "0" (uniform over 10 first
  // digits). We just need at least 100 to prove padding works.
  let leadingZero = 0;
  for (let i = 0; i < 2000; i++) {
    if (generateOTP()[0] === '0') leadingZero++;
  }
  if (leadingZero < 100) {
    throw new Error(`only ${leadingZero}/2000 leading-zero OTPs — padding broken?`);
  }
});

// ─────────────────────────────────────────────
console.log('\n── 4. OTP uniformity (modulo-bias check) ──');

expectOk('first digit uniform across 20,000 draws (chi-square)', () => {
  const counts = new Array<number>(10).fill(0);
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const c = generateOTP()[0] as string;
    const idx = parseInt(c, 10);
    counts[idx] = (counts[idx] as number) + 1;
  }
  const expected = N / 10;
  const chi = chiSquare(counts, expected);
  if (chi > 40) {
    throw new Error(
      `chi-square ${chi.toFixed(2)} exceeds threshold 40 — modulo bias likely`
    );
  }
});

expectOk('all concatenated digits uniform across 20,000 OTPs (chi-square)', () => {
  const counts = new Array<number>(10).fill(0);
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const o = generateOTP();
    for (const ch of o) {
      const idx = parseInt(ch, 10);
      counts[idx] = (counts[idx] as number) + 1;
    }
  }
  const expected = (N * OTP_LENGTH) / 10;
  const chi = chiSquare(counts, expected);
  if (chi > 40) {
    throw new Error(`chi-square ${chi.toFixed(2)} exceeds threshold 40`);
  }
});

expectOk('all 6 positions individually uniform (per-position sanity)', () => {
  const counts: number[][] = Array.from({ length: OTP_LENGTH }, () =>
    new Array<number>(10).fill(0)
  );
  const N = 5000;
  for (let i = 0; i < N; i++) {
    const o = generateOTP();
    for (let p = 0; p < OTP_LENGTH; p++) {
      const c = o[p] as string;
      const idx = parseInt(c, 10);
      const bucket = counts[p] as number[];
      bucket[idx] = (bucket[idx] as number) + 1;
    }
  }
  const expected = N / 10;
  for (let p = 0; p < OTP_LENGTH; p++) {
    const chi = chiSquare(counts[p] as number[], expected);
    if (chi > 40) {
      throw new Error(`position ${p}: chi-square ${chi.toFixed(2)} > 40`);
    }
  }
});

expectOk('no OTP ever exceeds the 10^6 space (implicitly tested via regex)', () => {
  // If randomInt ever returned a value >= 1_000_000, the padded string
  // would be 7 chars and the regex test above would already fail.
  // This test re-affirms the invariant on its own for clarity.
  for (let i = 0; i < 2000; i++) {
    const o = generateOTP();
    const asInt = parseInt(o, 10);
    if (!Number.isFinite(asInt) || asInt < 0 || asInt > 999999) {
      throw new Error(`out-of-range OTP: ${o}`);
    }
  }
});

// ─────────────────────────────────────────────
console.log('\n── 5. timingSafeEqual ──');

expectOk('equal strings return true', () => {
  if (!timingSafeEqual('abcdef', 'abcdef')) throw new Error('expected true');
});

expectOk('different same-length strings return false', () => {
  if (timingSafeEqual('abcdef', 'abcdeg')) throw new Error('expected false');
});

expectOk('different lengths return false (no throw)', () => {
  if (timingSafeEqual('a', 'aaaaaaaaaa')) throw new Error('expected false');
});

expectOk('empty strings equal → true', () => {
  if (!timingSafeEqual('', '')) throw new Error('expected true');
});

expectOk('empty vs non-empty → false', () => {
  if (timingSafeEqual('', 'x')) throw new Error('expected false');
});

expectOk('correct OTP comparison works', () => {
  const real = generateOTP();
  const userInput = real;
  const wrong = generateOTP();
  if (!timingSafeEqual(real, userInput)) throw new Error('correct OTP rejected');
  // Wrong one *might* coincidentally match (1 in 10^6). Skip if so.
  if (real !== wrong && timingSafeEqual(real, wrong)) {
    throw new Error('wrong OTP accepted');
  }
});

expectOk('non-string input returns false (no throw)', () => {
  if (timingSafeEqual(null as unknown as string, 'a')) {
    throw new Error('expected false for null');
  }
  if (timingSafeEqual('a', undefined as unknown as string)) {
    throw new Error('expected false for undefined');
  }
  if (timingSafeEqual(123 as unknown as string, '123')) {
    throw new Error('expected false for number');
  }
});

// ─────────────────────────────────────────────
console.log('\n── 6. Error class structure ──');

expectOk('TokenError has .code property', () => {
  const e = new TokenError('RANDOM_FAILED', 'msg');
  if (e.code !== 'RANDOM_FAILED') throw new Error(`code = ${e.code}`);
});

expectOk('TokenError .name is "TokenError"', () => {
  const e = new TokenError('INVALID_INPUT', 'msg');
  if (e.name !== 'TokenError') throw new Error(`name = ${e.name}`);
});

expectOk('TokenError instanceof Error', () => {
  const e = new TokenError('RANDOM_FAILED', 'msg');
  if (!(e instanceof Error)) throw new Error('not instanceof Error');
});

// ─────────────────────────────────────────────
console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
