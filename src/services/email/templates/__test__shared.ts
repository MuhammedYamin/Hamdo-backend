import { escapeHtml, renderEmailLayout } from './shared.js';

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

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const expectOk = (label: string, fn: () => void): void => {
  try {
    fn();
    pass(label);
  } catch (err) {
    fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`);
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

console.log('\n══════════════════════════════════════════════════════════');
console.log(' email templates/shared.ts adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────
console.log('── 1. escapeHtml — basic ──');

expectEq('empty string in → empty string out', escapeHtml(''), '');
expectEq('plain ASCII unchanged', escapeHtml('hello world'), 'hello world');
expectEq('digits unchanged', escapeHtml('12345'), '12345');
expectEq('hyphens/underscores unchanged', escapeHtml('a-b_c'), 'a-b_c');

console.log('\n── 2. escapeHtml — the five dangerous characters ──');

expectEq('ampersand escaped', escapeHtml('a&b'), 'a&amp;b');
expectEq('less-than escaped', escapeHtml('a<b'), 'a&lt;b');
expectEq('greater-than escaped', escapeHtml('a>b'), 'a&gt;b');
expectEq('double quote escaped', escapeHtml('a"b'), 'a&quot;b');
expectEq('single quote escaped', escapeHtml("a'b"), 'a&#39;b');

console.log('\n── 3. escapeHtml — order correctness (& first) ──');

expectEq(
  'pre-escaped entity does NOT double-escape correctly',
  // The SOURCE has the four chars `&lt;`. We want the OUTPUT to be the
  // HTML for the literal string "&lt;", which is "&amp;lt;".
  escapeHtml('&lt;'),
  '&amp;lt;'
);

expectEq(
  'ampersand-first prevents partial re-escape',
  escapeHtml('&<>'),
  '&amp;&lt;&gt;'
);

console.log('\n── 4. escapeHtml — attack payloads ──');

expectNotContains(
  'script tag neutralized',
  escapeHtml('<script>alert(1)</script>'),
  '<script>'
);
expectContains(
  'script tag fully escaped',
  escapeHtml('<script>alert(1)</script>'),
  '&lt;script&gt;alert(1)&lt;/script&gt;'
);

expectNotContains(
  'img onerror payload neutralized',
  escapeHtml('<img src=x onerror=alert(1)>'),
  '<img'
);

expectNotContains(
  'attribute-break payload neutralized',
  escapeHtml('" onmouseover="alert(1)'),
  '" onmouseover="'
);

expectNotContains(
  'svg onload payload neutralized',
  escapeHtml('<svg onload=alert(1)>'),
  '<svg'
);

expectNotContains(
  'iframe payload neutralized',
  escapeHtml('<iframe src="evil.com"></iframe>'),
  '<iframe'
);

expectNotContains(
  'javascript: URL still fine when quoted',
  escapeHtml('javascript:alert(1)'),
  '<'  // no tag introduction
);

console.log('\n── 5. escapeHtml — unicode preservation ──');

expectEq('Arabic preserved', escapeHtml('مرحبا'), 'مرحبا');
expectEq('Kannada preserved', escapeHtml('ನಮಸ್ಕಾರ'), 'ನಮಸ್ಕಾರ');
expectEq('Malayalam preserved', escapeHtml('നമസ്കാരം'), 'നമസ്കാരം');
expectEq('emoji preserved', escapeHtml('🚀🌙'), '🚀🌙');
expectEq('accented latin preserved', escapeHtml('café'), 'café');
expectEq(
  'unicode + dangerous char combo handled',
  escapeHtml('café <b>bold</b>'),
  'café &lt;b&gt;bold&lt;/b&gt;'
);

console.log('\n── 6. escapeHtml — robustness ──');

expectEq(
  'null input → empty string (no throw)',
  escapeHtml(null as unknown as string),
  ''
);
expectEq(
  'undefined input → empty string (no throw)',
  escapeHtml(undefined as unknown as string),
  ''
);
expectEq(
  'number input → empty string (no throw)',
  escapeHtml(42 as unknown as string),
  ''
);

expectOk('100 KB input handled quickly', () => {
  const start = Date.now();
  const big = '<'.repeat(100_000);
  const out = escapeHtml(big);
  const elapsed = Date.now() - start;
  if (elapsed > 200) throw new Error(`took ${elapsed}ms`);
  if (out.length !== big.length + 3 * 100_000) {
    // "&lt;" is 4 chars per "<" — replaced 1 char with 4, so adds 3
    throw new Error(`unexpected output length ${out.length}`);
  }
});

console.log('\n── 7. renderEmailLayout — structure ──');

const layout = renderEmailLayout({
  preheader: 'Your Hamdoo verification code',
  bodyHtml: '<p>Hello</p>',
});

expectContains('has DOCTYPE', layout, '<!DOCTYPE html>');
expectContains('has html lang', layout, '<html lang="en">');
expectContains('has UTF-8 charset meta', layout, 'charset="utf-8"');
expectContains('has viewport meta', layout, 'name="viewport"');
expectContains('has Apple reformatting meta', layout, 'x-apple-disable-message-reformatting');
expectContains('contains Hamdoo brand text', layout, '>Hamdoo</div>');
expectContains('contains body fragment unmodified', layout, '<p>Hello</p>');
expectContains('contains preheader text', layout, 'Your Hamdoo verification code');
expectContains('uses table layout (Outlook compat)', layout, '<table role="presentation"');
expectContains('contains footer text', layout, 'Sent by Hamdoo');

console.log('\n── 8. renderEmailLayout — preheader escaping ──');

const xssPreheader = renderEmailLayout({
  preheader: '<script>alert(1)</script>',
  bodyHtml: '<p>Safe</p>',
});
expectNotContains(
  'preheader script tag neutralized',
  xssPreheader,
  '<script>alert(1)</script>'
);
expectContains(
  'preheader escaped correctly',
  xssPreheader,
  '&lt;script&gt;alert(1)&lt;/script&gt;'
);

console.log('\n── 9. renderEmailLayout — bodyHtml contract ──');

// The layout does NOT escape bodyHtml — template authors are responsible
// for escaping any user values they interpolate. This test documents that
// contract so it can never be "fixed" by mistake.
const rawBody = renderEmailLayout({
  preheader: 'x',
  bodyHtml: '<p>already-escaped-by-template</p>',
});
expectContains(
  'bodyHtml trusted verbatim (contract)',
  rawBody,
  '<p>already-escaped-by-template</p>'
);

console.log('\n── 10. renderEmailLayout — empty preheader is fine ──');

expectOk('empty preheader produces valid layout', () => {
  const out = renderEmailLayout({ preheader: '', bodyHtml: '<p>x</p>' });
  if (!out.includes('<p>x</p>')) throw new Error('body missing');
});

console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
