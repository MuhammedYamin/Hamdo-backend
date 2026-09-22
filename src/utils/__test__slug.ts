import { generateSlug } from './slug.js';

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

const expectSlug = (label: string, input: string, expected: string): void => {
  try {
    const actual = generateSlug(input);
    if (actual === expected) {
      pass(label);
    } else {
      fail(label, `expected "${expected}", got "${actual}"`);
    }
  } catch (err) {
    fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`);
  }
};

const expectOk = (label: string, fn: () => void): void => {
  try {
    fn();
    pass(label);
  } catch (err) {
    fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`);
  }
};

const expectMatch = (label: string, input: string, pattern: RegExp): void => {
  try {
    const actual = generateSlug(input);
    if (pattern.test(actual)) {
      pass(label);
    } else {
      fail(label, `"${actual}" does not match ${pattern}`);
    }
  } catch (err) {
    fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`);
  }
};

console.log('\n══════════════════════════════════════════════════════════');
console.log(' slug.ts suite — multilingual production-grade');
console.log('══════════════════════════════════════════════════════════\n');

// ─────────────────────────────────────────────
console.log('── 1. English / Latin ──');

expectSlug('basic lowercase + hyphen', 'Hello World', 'hello-world');
expectSlug('already lowercase', 'hello world', 'hello-world');
expectSlug('uppercase only', 'HELLO', 'hello');
expectSlug('numbers preserved', 'Article 42', 'article-42');
expectSlug('mixed case + digits', 'Surah Al-Kahf 18', 'surah-al-kahf-18');
expectSlug('multiple spaces collapse', 'Hello    World', 'hello-world');
expectSlug('leading/trailing whitespace trimmed', '   hello   ', 'hello');
expectSlug('punctuation as separator', 'Hello, World!', 'hello-world');
expectSlug('apostrophe removed, not separator', "What's up?", 'whats-up');
expectSlug('smart apostrophe removed', 'What\u2019s up', 'whats-up');
expectSlug('consecutive hyphens collapse', 'a--b', 'a-b');

// ─────────────────────────────────────────────
console.log('\n── 2. Latin with accents (accent-preserving) ──');

expectSlug('café keeps the accent', 'café', 'café');
expectSlug('Résumé Tips', 'Résumé Tips', 'résumé-tips');
expectSlug('Naïve Approach', 'Naïve Approach', 'naïve-approach');
expectSlug('Über Alles', 'Über Alles', 'über-alles');
expectSlug('Crème Brûlée', 'Crème Brûlée', 'crème-brûlée');

// ─────────────────────────────────────────────
console.log('\n── 3. Arabic ──');

expectSlug('Arabic title preserved', 'مقدمة في الفقه', 'مقدمة-في-الفقه');
expectSlug('Arabic with Latin mix', 'Fiqh مقدمة Intro', 'fiqh-مقدمة-intro');
expectSlug('Arabic with digits', 'سورة 18 الكهف', 'سورة-18-الكهف');
expectSlug('Arabic with Tatweel (kashida)', 'مـــقدمة', 'مـــقدمة');

// ─────────────────────────────────────────────
console.log('\n── 4. Urdu ──');

expectSlug('Urdu title preserved', 'اسلام کا تعارف', 'اسلام-کا-تعارف');
expectSlug('Urdu with Latin mix', 'Islam اسلام', 'islam-اسلام');

// ─────────────────────────────────────────────
console.log('\n── 5. Hindi / Devanagari ──');

expectSlug('Hindi title preserved', 'इस्लाम का परिचय', 'इस्लाम-का-परिचय');
expectSlug(
  'Devanagari combining marks preserved',
  'क़ुरआन',
  'क़ुरआन'
);
expectSlug(
  'Devanagari with nukta preserved',
  'फ़िक़्ह',
  'फ़िक़्ह'
);

// ─────────────────────────────────────────────
console.log('\n── 6. Kannada ──');

expectSlug('Kannada title preserved', 'ಇಸ್ಲಾಂ ಪರಿಚಯ', 'ಇಸ್ಲಾಂ-ಪರಿಚಯ');
expectSlug(
  'Kannada with combining vowel signs preserved',
  'ಕುರಾನ್',
  'ಕುರಾನ್'
);

// ─────────────────────────────────────────────
console.log('\n── 7. Malayalam ──');

expectSlug('Malayalam title preserved', 'ഇസ്ലാം പരിചയം', 'ഇസ്ലാം-പരിചയം');
expectSlug(
  'Malayalam with chandrakkala preserved',
  'ഖുർആൻ',
  'ഖുർആൻ'
);

// ─────────────────────────────────────────────
console.log('\n── 8. Tamil ──');

expectSlug('Tamil title preserved', 'இஸ்லாம் அறிமுகம்', 'இஸ்லாம்-அறிமுகம்');

// ─────────────────────────────────────────────
console.log('\n── 9. Bengali ──');

expectSlug('Bengali title preserved', 'ইসলাম পরিচিতি', 'ইসলাম-পরিচিতি');

// ─────────────────────────────────────────────
console.log('\n── 10. Other world scripts ──');

expectSlug('Chinese title preserved', '伊斯兰教简介', '伊斯兰教简介');
expectSlug('Japanese title preserved', 'イスラーム入門', 'イスラーム入門');
expectSlug('Korean title preserved', '이슬람 소개', '이슬람-소개');
expectSlug('Russian title preserved', 'Ислам введение', 'ислам-введение');
expectSlug('Greek title preserved', 'Εισαγωγή στο Ισλάμ', 'εισαγωγή-στο-ισλάμ');

// ─────────────────────────────────────────────
console.log('\n── 11. URL-dangerous characters stripped ──');

expectSlug('forward slash stripped', 'a/b', 'ab');
expectSlug('backslash stripped', 'a\\b', 'ab');
expectSlug('query marker stripped', 'a?b', 'ab');
expectSlug('fragment marker stripped', 'a#b', 'ab');
expectSlug('ampersand stripped', 'a&b', 'ab');
expectSlug('equals stripped', 'a=b', 'ab');
expectSlug('percent stripped', '50% off', '50-off');
expectSlug('plus stripped', 'a+b', 'ab');
expectSlug('colon stripped', 'a:b', 'ab');
expectSlug('at-sign stripped', 'a@b', 'ab');
expectSlug('comma stripped', 'a,b', 'ab');
expectSlug('semicolon stripped', 'a;b', 'ab');
expectSlug('period stripped', 'a.b', 'ab');
expectSlug('angle brackets stripped', 'a<b>c', 'abc');
expectSlug('curly braces stripped', 'a{b}c', 'abc');
expectSlug('pipe stripped', 'a|b', 'ab');

// ─────────────────────────────────────────────
console.log('\n── 12. URL-safe output invariant ──');

expectOk('output never contains slash, backslash, or null', () => {
  const dangerous = ['a/b', 'a\\b', 'a\0b', '../etc/passwd', 'a/b/../c'];
  for (const input of dangerous) {
    const slug = generateSlug(input);
    if (/[/\\\0]/.test(slug)) {
      throw new Error(`"${input}" → "${slug}" contains dangerous char`);
    }
  }
});

expectOk('output never contains ? # & = % + ; : @', () => {
  const bad = 'a?b#c&d=e%f+g;h:i@j';
  const slug = generateSlug(bad);
  if (/[?#&=%+;:@]/.test(slug)) {
    throw new Error(`"${slug}" contains URL-reserved char`);
  }
});

expectOk('path traversal attempts are neutralized', () => {
  const attempts = ['../../etc/passwd', '..\\..\\windows\\system32', '/../..'];
  for (const input of attempts) {
    const slug = generateSlug(input);
    if (slug.includes('/') || slug.includes('\\')) {
      throw new Error(`"${input}" → "${slug}" still contains path separator`);
    }
  }
});

// ─────────────────────────────────────────────
console.log('\n── 13. Fallback (no letters/numbers at all) ──');

expectSlug('emoji only → fallback', '🚀🌙⭐', 'article');
expectSlug('punctuation only → fallback', '?!@#$%', 'article');
expectSlug('empty string → fallback', '', 'article');
expectSlug('whitespace only → fallback', '     ', 'article');
expectSlug('hyphens only → fallback', '---', 'article');
expectSlug('mixed punctuation only → fallback', '...???!!!', 'article');

// ─────────────────────────────────────────────
console.log('\n── 14. Length capping (code-point safe) ──');

expectOk('output capped at 80 code points (ASCII)', () => {
  const long = 'a'.repeat(500);
  const slug = generateSlug(long);
  if (Array.from(slug).length > 80) {
    throw new Error(`length ${Array.from(slug).length} > 80`);
  }
});

expectOk('output capped at 80 code points (Arabic)', () => {
  const long = 'م'.repeat(500);
  const slug = generateSlug(long);
  if (Array.from(slug).length > 80) {
    throw new Error(`length ${Array.from(slug).length} > 80`);
  }
});

expectOk('output capped at 80 code points (Hindi)', () => {
  const long = 'क'.repeat(500);
  const slug = generateSlug(long);
  if (Array.from(slug).length > 80) {
    throw new Error(`length ${Array.from(slug).length} > 80`);
  }
});

expectOk('long sentence capped without trailing hyphen', () => {
  const long = Array(30).fill('word').join(' ');
  const slug = generateSlug(long);
  if (Array.from(slug).length > 80) throw new Error(`length too long`);
  if (slug.endsWith('-')) throw new Error(`trailing hyphen: "${slug}"`);
});

expectOk('500KB input returns quickly (length cap before regex)', () => {
  const start = Date.now();
  const huge = 'x'.repeat(500_000);
  const slug = generateSlug(huge);
  const elapsed = Date.now() - start;
  if (elapsed > 100) throw new Error(`took ${elapsed}ms`);
  if (Array.from(slug).length > 80) throw new Error(`length too long`);
});

expectOk('never produces a lone surrogate at the boundary', () => {
  // Repeated emoji + letter is a classic case that naive slicing breaks:
  // Array.from will iterate by code point, .slice on the code-point array
  // will not split a pair.
  const mixed = '🚀a'.repeat(200);
  const slug = generateSlug(mixed);
  // Lone surrogates throw when passed through encodeURIComponent
  try {
    encodeURIComponent(slug);
  } catch (err) {
    throw new Error(`slug contains lone surrogate: ${(err as Error).message}`);
  }
});

// ─────────────────────────────────────────────
console.log('\n── 15. Robustness (typed inputs) ──');

expectOk('null input → fallback (no throw)', () => {
  const slug = generateSlug(null as unknown as string);
  if (slug !== 'article') throw new Error(`got "${slug}"`);
});

expectOk('undefined input → fallback (no throw)', () => {
  const slug = generateSlug(undefined as unknown as string);
  if (slug !== 'article') throw new Error(`got "${slug}"`);
});

expectOk('number input → fallback (no throw)', () => {
  const slug = generateSlug(42 as unknown as string);
  if (slug !== 'article') throw new Error(`got "${slug}"`);
});

// ─────────────────────────────────────────────
console.log('\n── 16. Idempotency ──');

expectOk('generateSlug(generateSlug(x)) === generateSlug(x)', () => {
  const inputs = [
    'Hello World',
    'Résumé Tips',
    'Surah Al-Kahf 18',
    'مقدمة في الفقه',
    'ಇಸ್ಲಾಂ ಪರಿಚಯ',
    'ഇസ്ലാം പരിചയം',
    'இஸ்லாம் அறிமுகம்',
    "What's up?",
  ];
  for (const input of inputs) {
    const once = generateSlug(input);
    const twice = generateSlug(once);
    if (once !== twice) {
      throw new Error(`"${input}" → "${once}" → "${twice}"`);
    }
  }
});

// ─────────────────────────────────────────────
console.log('\n── 17. URL-encodability invariant ──');

expectMatch(
  'every slug is safely encodeURIComponent-able',
  'Résumé/../etc?passwd',
  /^[^/\\?#&=]+$/
);

expectOk('encodeURIComponent does not throw for any test input', () => {
  const inputs = [
    'مقدمة في الفقه',
    'ಇಸ್ಲಾಂ ಪರಿಚಯ',
    'ഇസ്ലാം പരിചയം',
    'இஸ்லாம் அறிமுகம்',
    'café résumé',
    '🚀 hello',
  ];
  for (const input of inputs) {
    const slug = generateSlug(input);
    // Throws URIError if slug contains lone surrogate
    encodeURIComponent(slug);
  }
});

// ─────────────────────────────────────────────
console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
