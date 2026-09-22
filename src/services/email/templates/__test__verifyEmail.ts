import { renderVerifyEmail } from './verifyEmail.js';
import { EmailError } from '../types.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;

const fmt = (n: number): string => n.toString().padStart(2, '0');
const pass = (label: string): void => { passed++; console.log(`[${fmt(passed + failed)}] PASS  ${label}`); };
const fail = (label: string, detail: string): void => { failed++; console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`); };

const expectOk = (label: string, fn: () => void): void => {
  try { fn(); pass(label); }
  catch (err) { fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`); }
};

const expectErr = (label: string, fn: () => void, code?: EmailError['code']): void => {
  try {
    fn();
    fail(label, 'expected throw, got none');
  } catch (err) {
    if (!(err instanceof EmailError)) {
      fail(label, `wrong error class: ${(err as Error).name}`);
      return;
    }
    if (code && err.code !== code) {
      fail(label, `expected code ${code}, got ${err.code}`);
      return;
    }
    pass(label);
  }
};

const expectContains = (label: string, haystack: string, needle: string): void => {
  if (haystack.includes(needle)) pass(label);
  else fail(label, `expected to contain ${JSON.stringify(needle)}`);
};

const expectNotContains = (label: string, haystack: string, needle: string): void => {
  if (!haystack.includes(needle)) pass(label);
  else fail(label, `expected NOT to contain ${JSON.stringify(needle)}`);
};

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

console.log('\n══════════════════════════════════════════════════════════');
console.log(' verifyEmail.ts adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────
console.log('── 1. Subject line ──');

const sample = renderVerifyEmail({
  name: 'Yamin',
  otp: '483291',
  expiresInMinutes: 15,
});

expectEq(
  'subject is exactly "Your Hamdoo verification code"',
  sample.subject,
  'Your Hamdoo verification code'
);
expectNotContains(
  'subject does NOT contain the OTP (log hygiene)',
  sample.subject,
  '483291'
);
expectNotContains(
  'subject does NOT contain the user name (avoid echoing user input to relays)',
  sample.subject,
  'Yamin'
);

// ─────────────────────────────────────────────
console.log('\n── 2. OTP appears correctly ──');

expectContains('OTP appears in HTML body', sample.html, '483291');
expectContains('OTP appears in plaintext body', sample.text, '483291');
expectContains(
  'OTP present verbatim (no visual spacing that could be copied)',
  sample.html,
  '>483291<'
);
expectContains(
  'OTP not double-escaped or mangled',
  sample.html,
  'letter-spacing:8px;">483291</div>'
);

// ─────────────────────────────────────────────
console.log('\n── 3. Greeting personalization ──');

expectContains(
  'personalized greeting when name provided',
  sample.html,
  'Hello Yamin,'
);
expectContains(
  'personalized greeting in plaintext',
  sample.text,
  'Hello Yamin,'
);

const noName = renderVerifyEmail({ name: null, otp: '111111', expiresInMinutes: 15 });
expectContains(
  'generic greeting when name null',
  noName.html,
  'Hello,'
);
expectNotContains(
  'no literal "null" appears in greeting',
  noName.html,
  'Hello null'
);
expectNotContains(
  'no literal "undefined" appears in greeting',
  noName.html,
  'Hello undefined'
);

const emptyName = renderVerifyEmail({ name: '   ', otp: '111111', expiresInMinutes: 15 });
expectContains(
  'whitespace-only name → generic greeting',
  emptyName.html,
  'Hello,'
);

// ─────────────────────────────────────────────
console.log('\n── 4. XSS in name is neutralized ──');

const xssName = renderVerifyEmail({
  name: '<script>alert(1)</script>',
  otp: '111111',
  expiresInMinutes: 15,
});
expectNotContains(
  'raw script tag in name neutralized',
  xssName.html,
  '<script>alert(1)</script>'
);
expectContains(
  'escaped form present instead',
  xssName.html,
  '&lt;script&gt;alert(1)&lt;/script&gt;'
);

const imgXss = renderVerifyEmail({
  name: '<img src=x onerror=alert(1)>',
  otp: '111111',
  expiresInMinutes: 15,
});
expectNotContains('img payload neutralized', imgXss.html, '<img');

const attrBreak = renderVerifyEmail({
  name: '" onmouseover="alert(1)',
  otp: '111111',
  expiresInMinutes: 15,
});
expectNotContains(
  'attribute-break payload neutralized (quotes escaped)',
  attrBreak.html,
  '" onmouseover="'
);

// ─────────────────────────────────────────────
console.log('\n── 5. Unicode names preserved ──');

const arabicName = renderVerifyEmail({
  name: 'ياسين',
  otp: '111111',
  expiresInMinutes: 15,
});
expectContains('Arabic name preserved', arabicName.html, 'ياسين');

const malayalamName = renderVerifyEmail({
  name: 'യാസിൻ',
  otp: '111111',
  expiresInMinutes: 15,
});
expectContains('Malayalam name preserved', malayalamName.html, 'യാസിൻ');

const kannadaName = renderVerifyEmail({
  name: 'ಯಾಸೀನ್',
  otp: '111111',
  expiresInMinutes: 15,
});
expectContains('Kannada name preserved', kannadaName.html, 'ಯಾಸೀನ್');

// ─────────────────────────────────────────────
console.log('\n── 6. Expiry phrasing ──');

expectContains('15 minutes plural form', sample.html, 'expires in 15 minutes');
expectContains('15 minutes in plaintext', sample.text, 'expires in 15 minutes');

const oneMin = renderVerifyEmail({ name: null, otp: '111111', expiresInMinutes: 1 });
expectContains('1 minute singular form', oneMin.html, 'expires in 1 minute.');
expectNotContains('no "1 minutes" grammar bug', oneMin.html, '1 minutes');

// ─────────────────────────────────────────────
console.log('\n── 7. Programmer-error rejection ──');

expectErr(
  'rejects OTP shorter than 6 digits',
  () => renderVerifyEmail({ name: null, otp: '12345', expiresInMinutes: 15 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects OTP longer than 6 digits',
  () => renderVerifyEmail({ name: null, otp: '1234567', expiresInMinutes: 15 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects OTP with letters',
  () => renderVerifyEmail({ name: null, otp: 'abc123', expiresInMinutes: 15 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects empty OTP',
  () => renderVerifyEmail({ name: null, otp: '', expiresInMinutes: 15 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects zero expiry',
  () => renderVerifyEmail({ name: null, otp: '111111', expiresInMinutes: 0 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects negative expiry',
  () => renderVerifyEmail({ name: null, otp: '111111', expiresInMinutes: -5 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects non-integer expiry',
  () => renderVerifyEmail({ name: null, otp: '111111', expiresInMinutes: 15.5 }),
  'INVALID_INPUT'
);

// ─────────────────────────────────────────────
console.log('\n── 8. Output shape & layout ──');

expectOk('returns object with subject, html, text', () => {
  const r = renderVerifyEmail({ name: null, otp: '111111', expiresInMinutes: 15 });
  if (typeof r.subject !== 'string' || r.subject.length === 0) throw new Error('bad subject');
  if (typeof r.html !== 'string' || r.html.length === 0) throw new Error('bad html');
  if (typeof r.text !== 'string' || r.text.length === 0) throw new Error('bad text');
});

expectContains('html contains layout wrapper (DOCTYPE)', sample.html, '<!DOCTYPE html>');
expectContains('html contains brand name', sample.html, '>Hamdoo</div>');
expectContains('html contains footer', sample.html, 'Sent by Hamdoo');
expectContains('preheader contains expiry', sample.html, 'code expires in 15 minutes');

expectNotContains(
  'plaintext does NOT contain html tags',
  sample.text,
  '<div'
);
expectNotContains('plaintext has no doctype', sample.text, '<!DOCTYPE');

// ─────────────────────────────────────────────
console.log('\n── 9. Robustness on malformed input ──');

expectOk('name as non-string does not crash', () => {
  const r = renderVerifyEmail({
    name: 42 as unknown as string,
    otp: '111111',
    expiresInMinutes: 15,
  });
  if (!r.html.includes('Hello,')) {
    throw new Error('expected generic greeting');
  }
});

expectOk('undefined name (typed) does not crash', () => {
  renderVerifyEmail({
    name: undefined as unknown as string,
    otp: '111111',
    expiresInMinutes: 15,
  });
});

// ─────────────────────────────────────────────
console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
