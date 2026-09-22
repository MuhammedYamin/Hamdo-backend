import {
  hashPassword,
  verifyPassword,
  validatePasswordForHashing,
  PasswordError,
} from './password.js';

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

/**
 * Callback return type is `unknown`, not `void`. Reason: we call this
 * helper with functions that resolve to a value (e.g. hashPassword
 * returns Promise<string>) and functions that resolve to nothing
 * (verifyPassword returns Promise<boolean>, but a bad test might return
 * void). `unknown` accepts both, and `await fn()` on any value is legal —
 * await on a non-thenable just yields the value back.
 */
type TestFn = () => unknown;

const expectOk = async (label: string, fn: TestFn): Promise<void> => {
  try {
    await fn();
    pass(label);
  } catch (err) {
    fail(
      label,
      `expected success, got ${(err as Error).name}: ${(err as Error).message}`
    );
  }
};

const expectErr = async (
  label: string,
  fn: TestFn,
  code?: PasswordError['code']
): Promise<void> => {
  try {
    await fn();
    fail(label, 'expected throw, got none');
  } catch (err) {
    if (!(err instanceof PasswordError)) {
      fail(
        label,
        `wrong error class — expected PasswordError, got ${(err as Error).name}: ${(err as Error).message}`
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

const expectFalse = async (
  label: string,
  fn: () => Promise<boolean>
): Promise<void> => {
  try {
    const result = await fn();
    if (result === false) {
      pass(label);
    } else {
      fail(label, `expected false, got ${String(result)}`);
    }
  } catch (err) {
    fail(
      label,
      `expected false, threw ${(err as Error).name}: ${(err as Error).message}`
    );
  }
};

const expectTrue = async (
  label: string,
  fn: () => Promise<boolean>
): Promise<void> => {
  try {
    const result = await fn();
    if (result === true) {
      pass(label);
    } else {
      fail(label, `expected true, got ${String(result)}`);
    }
  } catch (err) {
    fail(
      label,
      `expected true, threw ${(err as Error).name}: ${(err as Error).message}`
    );
  }
};
// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' password.ts adversarial suite — production-grade');
  console.log('══════════════════════════════════════════════════════════\n');

  // ─────────────────────────────────────────────
  // Fixtures — hash once, reuse. bcrypt-12 is deliberately slow.
  // ─────────────────────────────────────────────
  const PW_A = 'correct-horse-battery-staple';
  const PW_A_WRONG = 'correct-horse-battery-stapl3'; // differs only in last char
  const PW_8CHAR = '12345678';
  const PW_72BYTE = 'a'.repeat(72);
  const PW_73BYTE = 'a'.repeat(72) + 'X';
  const PW_18EMOJI = '😀'.repeat(18); // 36 chars, 72 bytes
  const PW_19EMOJI = '😀'.repeat(19); // 38 chars, 76 bytes

  const HASH_A = await hashPassword(PW_A);
  const HASH_A2 = await hashPassword(PW_A);
  const HASH_72BYTE = await hashPassword(PW_72BYTE);
  const HASH_8CHAR = await hashPassword(PW_8CHAR);

  // ─────────────────────────────────────────────
  console.log('── 1. Hash format & cost ──');

  await expectOk('hash starts with $2b$ prefix', () => {
    if (!HASH_A.startsWith('$2b$')) throw new Error(`got prefix ${HASH_A.slice(0, 4)}`);
  });

  await expectOk('hash embeds cost factor 12', () => {
    if (!/^\$2[aby]\$12\$/.test(HASH_A)) {
      throw new Error(`cost not 12 — hash prefix: ${HASH_A.slice(0, 7)}`);
    }
  });

  await expectOk('hash is exactly 60 chars (bcrypt standard)', () => {
    if (HASH_A.length !== 60) throw new Error(`length ${HASH_A.length}`);
  });

  await expectOk('hash structure matches strict bcrypt regex', () => {
    if (!/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/.test(HASH_A)) {
      throw new Error('structure mismatch');
    }
  });

  // ─────────────────────────────────────────────
  console.log('\n── 2. Verify — happy path & precision ──');

  await expectTrue('correct password verifies true', () =>
    verifyPassword(PW_A, HASH_A)
  );

  await expectFalse('wrong password (last char differs) verifies false', () =>
    verifyPassword(PW_A_WRONG, HASH_A)
  );

  await expectFalse('case-sensitive: uppercase variant rejected', () =>
    verifyPassword(PW_A.toUpperCase(), HASH_A)
  );

  await expectFalse('whitespace-sensitive: leading space rejected', () =>
    verifyPassword(` ${PW_A}`, HASH_A)
  );

  await expectFalse('whitespace-sensitive: trailing space rejected', () =>
    verifyPassword(`${PW_A} `, HASH_A)
  );

  // ─────────────────────────────────────────────
  console.log('\n── 3. Salt randomness ──');

  await expectOk('same input → different hashes (salt is random)', () => {
    if (HASH_A === HASH_A2) throw new Error('hashes are identical — salt not random');
  });

  await expectTrue('both hashes verify against original password', async () => {
    const a = await verifyPassword(PW_A, HASH_A);
    const b = await verifyPassword(PW_A, HASH_A2);
    if (!a || !b) throw new Error(`a=${a} b=${b}`);
    return true;
  });

  await expectFalse('neither hash accepts wrong password', async () => {
    const a = await verifyPassword(PW_A_WRONG, HASH_A);
    const b = await verifyPassword(PW_A_WRONG, HASH_A2);
    if (a || b) throw new Error(`a=${a} b=${b}`);
    return false;
  });

  // ─────────────────────────────────────────────
  console.log('\n── 4. Length validation (hashPassword) ──');

  await expectErr('empty string rejected', () => hashPassword(''), 'EMPTY');

  await expectErr('7 chars rejected (below minimum 8)', () =>
    hashPassword('1234567'), 'TOO_SHORT'
  );

  await expectOk('8 chars accepted (at minimum)', async () => {
    const h = await hashPassword('12345678');
    if (h.length !== 60) throw new Error('bad hash returned');
  });

  await expectOk('exactly 72 ASCII bytes accepted (at maximum)', async () => {
    const h = await hashPassword(PW_72BYTE);
    if (h.length !== 60) throw new Error('bad hash returned');
  });

  await expectErr('73 ASCII bytes rejected (over maximum)', () =>
    hashPassword(PW_73BYTE), 'TOO_LONG'
  );

  await expectOk('18 emoji accepted (36 chars / 72 bytes)', async () => {
    // Byte-count matters, not char-count: emoji are 4 bytes each.
    const h = await hashPassword(PW_18EMOJI);
    if (h.length !== 60) throw new Error('bad hash returned');
  });

  await expectErr('19 emoji rejected (38 chars / 76 bytes)', () =>
    hashPassword(PW_19EMOJI), 'TOO_LONG'
  );

  // ─────────────────────────────────────────────
  console.log('\n── 5. bcrypt 72-byte truncation attack ──');

  // This is the finding that drives the verifyPassword fix.
  // An attacker who knows the first 72 bytes of a password could otherwise
  // append arbitrary bytes and still authenticate — bcrypt silently truncates.

  await expectErr('hashPassword refuses a 73-byte password (closes source)', () =>
    hashPassword(PW_73BYTE), 'TOO_LONG'
  );

  await expectFalse('verifyPassword refuses 73-byte input against 72-byte hash (closes verify)', () =>
    verifyPassword(PW_73BYTE, HASH_72BYTE)
  );

  await expectFalse('verifyPassword refuses 200-byte input', () =>
    verifyPassword('a'.repeat(200), HASH_A)
  );

  // ─────────────────────────────────────────────
  console.log('\n── 6. verifyPassword robustness ──');

  await expectFalse('empty password returns false (no throw)', () =>
    verifyPassword('', HASH_A)
  );

  await expectFalse('empty hash returns false (no throw)', () =>
    verifyPassword(PW_A, '')
  );

  await expectFalse('null password (typed) returns false', () =>
    verifyPassword(null as unknown as string, HASH_A)
  );

  await expectFalse('null hash (typed) returns false', () =>
    verifyPassword(PW_A, null as unknown as string)
  );

  await expectFalse('undefined password (typed) returns false', () =>
    verifyPassword(undefined as unknown as string, HASH_A)
  );

  await expectFalse('malformed hash returns false, no throw', () =>
    verifyPassword(PW_A, 'not-a-bcrypt-hash')
  );

  await expectFalse('truncated hash returns false, no throw', () =>
    verifyPassword(PW_A, HASH_A.slice(0, 30))
  );

  await expectFalse('hash with wrong cost prefix returns false', () =>
    verifyPassword(PW_A, HASH_A.replace('$2b$12$', '$2b$04$'))
  );

  // Note: bcrypt.compare between hashes of different cost would still work
  // if the salt+password were identical. This check just confirms our
  // 8-char fixture hash does not accidentally match PW_A.
  await expectFalse('8-char hash does not verify against longer password', () =>
    verifyPassword(PW_A, HASH_8CHAR)
  );

  // ─────────────────────────────────────────────
  console.log('\n── 7. Error class structure ──');

  await expectOk('PasswordError has .code property', () => {
    const e = new PasswordError('TOO_SHORT', 'msg');
    if (e.code !== 'TOO_SHORT') throw new Error(`code = ${e.code}`);
  });

  await expectOk('PasswordError .name is "PasswordError"', () => {
    const e = new PasswordError('EMPTY', 'msg');
    if (e.name !== 'PasswordError') throw new Error(`name = ${e.name}`);
  });

  await expectOk('PasswordError instanceof Error', () => {
    const e = new PasswordError('HASH_FAILED', 'msg');
    if (!(e instanceof Error)) throw new Error('not instanceof Error');
  });

  await expectOk('validatePasswordForHashing throws typed errors', () => {
    try {
      validatePasswordForHashing('');
      throw new Error('did not throw');
    } catch (err) {
      if (!(err instanceof PasswordError) || err.code !== 'EMPTY') {
        throw new Error(`wrong error: ${(err as Error).message}`);
      }
    }
  });

  // ─────────────────────────────────────────────
  console.log('\n── 8. Log hygiene (no password leakage) ──');

  await expectOk('console.error never contains the plaintext password', async () => {
    const SECRET = 'leak-detector-password-9';
    const captured: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]): void => {
      captured.push(args.map((a) => String(a)).join(' '));
    };

    try {
      // Trigger the error path in verifyPassword: malformed hash.
      // If bcrypt throws internally, our catch block logs. If it doesn't
      // throw, nothing is logged — either way the secret must not leak.
      await verifyPassword(SECRET, 'malformed-hash-that-might-throw');
    } finally {
      console.error = original;
    }

    for (const line of captured) {
      if (line.includes(SECRET)) {
        throw new Error('secret leaked into console.error output');
      }
    }
  });

  // ─────────────────────────────────────────────
  // Report
  // ─────────────────────────────────────────────
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
  console.log('══════════════════════════════════════════════════════════\n');

  process.exit(failed > 0 ? 1 : 0);
};

main().catch((err) => {
  console.error('Suite crashed:', err);
  process.exit(1);
});
