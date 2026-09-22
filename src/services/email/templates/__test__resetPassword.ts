import { renderResetPassword } from './resetPassword.js';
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
console.log(' resetPassword.ts adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────
console.log('── 1. Subject ──');

const sample = renderResetPassword({
  name: 'Yamin',
  resetUrl: 'https://hamdooapp.com/reset-password?token=abc123def456',
  expiresInMinutes: 30,
});

expectEq(
  'subject is exactly "Reset your Hamdoo password"',
  sample.subject,
  'Reset your Hamdoo password'
);
expectNotContains(
  'subject does NOT contain the token',
  sample.subject,
  'abc123def456'
);
expectNotContains(
  'subject does NOT contain user name',
  sample.subject,
  'Yamin'
);

// ─────────────────────────────────────────────
console.log('\n── 2. URL appears in all three sections ──');

const url = 'https://hamdooapp.com/reset-password?token=abc123def456';
expectContains('URL in HTML href', sample.html, `href="${url}"`);
expectContains('URL as visible copy-paste text', sample.html, `>${url}<`);
expectContains('URL in plaintext body', sample.text, url);

// ─────────────────────────────────────────────
console.log('\n── 3. URL escaping for query strings ──');

const urlWithAmp = 'https://hamdooapp.com/reset?token=abc&user=42&src=email';
const withAmp = renderResetPassword({
  name: null,
  resetUrl: urlWithAmp,
  expiresInMinutes: 30,
});
// escapeHtml turns & → &amp;. Browsers resolve &amp; in href back to &
// so the URL the server receives is identical to the original.
expectContains('& escaped in href', withAmp.html, 'token=abc&amp;user=42&amp;src=email');
expectContains('& escaped in visible text', withAmp.html, 'token=abc&amp;user=42&amp;src=email');
expectContains(
  'plaintext keeps raw & (no HTML escaping there)',
  withAmp.text,
  urlWithAmp
);

// ─────────────────────────────────────────────
console.log('\n── 4. XSS in name neutralized ──');

const xssName = renderResetPassword({
  name: '<script>alert(1)</script>',
  resetUrl: 'https://hamdooapp.com/reset?token=x',
  expiresInMinutes: 30,
});
expectNotContains('script tag neutralized', xssName.html, '<script>alert(1)</script>');
expectContains(
  'escaped form present instead',
  xssName.html,
  '&lt;script&gt;alert(1)&lt;/script&gt;'
);

const imgXss = renderResetPassword({
  name: '<img src=x onerror=alert(1)>',
  resetUrl: 'https://hamdooapp.com/reset?token=x',
  expiresInMinutes: 30,
});
expectNotContains('img payload neutralized', imgXss.html, '<img');

// ─────────────────────────────────────────────
console.log('\n── 5. Greeting personalization ──');

expectContains(
  'personalized greeting when name provided',
  sample.html,
  'Hello Yamin,'
);
expectContains('personalized greeting in plaintext', sample.text, 'Hello Yamin,');

const noName = renderResetPassword({
  name: null,
  resetUrl: 'https://x.com/reset',
  expiresInMinutes: 30,
});
expectContains('generic greeting when name null', noName.html, 'Hello,');
expectNotContains('no literal "null" in greeting', noName.html, 'Hello null');

// ─────────────────────────────────────────────
console.log('\n── 6. Unicode name preservation ──');

const arabicName = renderResetPassword({
  name: 'ياسين',
  resetUrl: 'https://x.com/reset',
  expiresInMinutes: 30,
});
expectContains('Arabic name preserved', arabicName.html, 'ياسين');

const malayalamName = renderResetPassword({
  name: 'യാസിൻ',
  resetUrl: 'https://x.com/reset',
  expiresInMinutes: 30,
});
expectContains('Malayalam name preserved', malayalamName.html, 'യാസിൻ');

// ─────────────────────────────────────────────
console.log('\n── 7. Expiry phrasing ──');

expectContains('30 minutes plural', sample.html, 'expires in 30 minutes');
expectContains('30 minutes in plaintext', sample.text, 'expires in 30 minutes');

const oneMin = renderResetPassword({
  name: null,
  resetUrl: 'https://x.com/r',
  expiresInMinutes: 1,
});
expectContains('1 minute singular', oneMin.html, 'expires in 1 minute.');
expectNotContains('no "1 minutes" bug', oneMin.html, '1 minutes');

// ─────────────────────────────────────────────
console.log('\n── 8. Programmer-error rejection ──');

expectErr(
  'rejects empty URL',
  () => renderResetPassword({ name: null, resetUrl: '', expiresInMinutes: 30 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects relative URL',
  () => renderResetPassword({ name: null, resetUrl: '/reset?token=x', expiresInMinutes: 30 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects javascript: URI (no href injection)',
  () => renderResetPassword({ name: null, resetUrl: 'javascript:alert(1)', expiresInMinutes: 30 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects data: URI',
  () => renderResetPassword({
    name: null,
    resetUrl: 'data:text/html,<script>alert(1)</script>',
    expiresInMinutes: 30,
  }),
  'INVALID_INPUT'
);
expectErr(
  'rejects non-string URL',
  () => renderResetPassword({
    name: null,
    resetUrl: 42 as unknown as string,
    expiresInMinutes: 30,
  }),
  'INVALID_INPUT'
);
expectErr(
  'rejects zero expiry',
  () => renderResetPassword({ name: null, resetUrl: 'https://x.com/r', expiresInMinutes: 0 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects negative expiry',
  () => renderResetPassword({ name: null, resetUrl: 'https://x.com/r', expiresInMinutes: -1 }),
  'INVALID_INPUT'
);
expectErr(
  'rejects non-integer expiry',
  () => renderResetPassword({ name: null, resetUrl: 'https://x.com/r', expiresInMinutes: 30.5 }),
  'INVALID_INPUT'
);

// ─────────────────────────────────────────────
console.log('\n── 9. Scheme acceptance (positive cases) ──');

expectOk('https URL accepted', () => {
  renderResetPassword({ name: null, resetUrl: 'https://x.com/r', expiresInMinutes: 30 });
});
expectOk('http URL accepted (localhost dev)', () => {
  renderResetPassword({ name: null, resetUrl: 'http://localhost:3000/reset?token=x', expiresInMinutes: 30 });
});
expectOk('hamdoo:// deep-link accepted', () => {
  renderResetPassword({ name: null, resetUrl: 'hamdoo://reset?token=x', expiresInMinutes: 30 });
});

// ─────────────────────────────────────────────
console.log('\n── 10. Output shape & layout ──');

expectOk('returns subject, html, text', () => {
  if (typeof sample.subject !== 'string' || sample.subject.length === 0) throw new Error('bad subject');
  if (typeof sample.html !== 'string' || sample.html.length === 0) throw new Error('bad html');
  if (typeof sample.text !== 'string' || sample.text.length === 0) throw new Error('bad text');
});

expectContains('html has DOCTYPE', sample.html, '<!DOCTYPE html>');
expectContains('html has brand', sample.html, '>Hamdoo</div>');
expectContains('html has button text', sample.html, '>Reset password</a>');
expectContains(
  'html mentions "will not be changed" safety line',
  sample.html,
  'Your password will not be changed'
);
expectNotContains('plaintext has no html tags', sample.text, '<div');
expectNotContains('plaintext has no doctype', sample.text, '<!DOCTYPE');

expectContains(
  'plaintext contains "will not be changed" line',
  sample.text,
  'Your password will not be changed'
);

// ─────────────────────────────────────────────
console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
