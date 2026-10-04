import {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  googleAuthSchema,
  updateProfileSchema,
} from './auth.validators.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;

const fmt = (n: number): string => n.toString().padStart(2, '0');
const pass = (label: string): void => { passed++; console.log(`[${fmt(passed + failed)}] PASS  ${label}`); };
const fail = (label: string, detail: string): void => { failed++; console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`); };

const expectPass = <T>(label: string, schema: { safeParse: (v: unknown) => { success: boolean; data?: T; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, input: unknown): T | undefined => {
  const r = schema.safeParse(input);
  if (r.success) { pass(label); return r.data as T; }
  fail(label, `expected success, got issues: ${JSON.stringify(r.error?.issues)}`);
  return undefined;
};

const expectFail = (label: string, schema: { safeParse: (v: unknown) => { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, input: unknown, expectedPath?: string): void => {
  const r = schema.safeParse(input);
  if (r.success) { fail(label, 'expected failure, got success'); return; }
  if (expectedPath) {
    const issues = r.error?.issues ?? [];
    const found = issues.some((i) => i.path.join('.') === expectedPath);
    if (!found) {
      fail(label, `expected issue at path "${expectedPath}", got: ${JSON.stringify(issues.map((i) => i.path.join('.')))}`);
      return;
    }
  }
  pass(label);
};

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

console.log('\n══════════════════════════════════════════════════════════');
console.log(' auth.validators.ts adversarial suite');
console.log('══════════════════════════════════════════════════════════\n');

const validRegister = {
  email: 'yamin@example.com',
  password: 'correct-horse-battery',
  name: 'Yamin',
  phone: '+919876543210',
  turnstileToken: 'turnstile-token-abc123',
};

// ─────────────────────────────────────────────
console.log('── 1. registerSchema — happy path ──');

expectPass('valid full payload (no gender/dob) passes', registerSchema, validRegister);
expectPass('with gender and dob also passes', registerSchema, {
  ...validRegister,
  gender: 'male',
  dob: '15-01-1995',
});
expectPass('with only gender passes', registerSchema, { ...validRegister, gender: 'male' });
expectPass('with only dob passes', registerSchema, { ...validRegister, dob: '15-01-1995' });
expectPass('phone with spaces/dashes accepted', registerSchema, { ...validRegister, phone: '+91 98765-43210' });
expectPass('phone with parens accepted', registerSchema, { ...validRegister, phone: '+1 (555) 123-4567' });

// ─────────────────────────────────────────────
console.log('\n── 2. registerSchema — email normalization & rules ──');

const norm = expectPass('email is trimmed and lowercased', registerSchema, {
  ...validRegister,
  email: '  Foo@Bar.com  ',
});
expectEq('trim + lowercase applied', norm?.email, 'foo@bar.com');

expectFail('missing email rejected', registerSchema, { ...validRegister, email: undefined }, 'email');
expectFail('empty email rejected', registerSchema, { ...validRegister, email: '' }, 'email');
expectFail('invalid email (no @) rejected', registerSchema, { ...validRegister, email: 'notanemail' }, 'email');
expectFail('invalid email (no TLD) rejected', registerSchema, { ...validRegister, email: 'a@b' }, 'email');
expectFail('email too long rejected', registerSchema, { ...validRegister, email: 'a'.repeat(250) + '@example.com' }, 'email');
expectFail('email with spaces inside rejected', registerSchema, { ...validRegister, email: 'a b@example.com' }, 'email');
expectFail('email as number rejected', registerSchema, { ...validRegister, email: 42 }, 'email');

// ─────────────────────────────────────────────
console.log('\n── 3. registerSchema — password ──');

expectFail('password shorter than 8 rejected', registerSchema, { ...validRegister, password: 'short1' }, 'password');
expectPass('password exactly 8 accepted', registerSchema, { ...validRegister, password: '12345678' });
expectFail('password all whitespace rejected', registerSchema, { ...validRegister, password: '        ' }, 'password');
expectPass('password with embedded spaces accepted', registerSchema, { ...validRegister, password: 'correct horse battery' });
expectFail('password over 72 bytes rejected (ASCII)', registerSchema, { ...validRegister, password: 'a'.repeat(73) }, 'password');
expectPass('password exactly 72 ASCII bytes accepted', registerSchema, { ...validRegister, password: 'a'.repeat(72) });
expectFail('password over 72 bytes rejected (emoji)', registerSchema, { ...validRegister, password: '😀'.repeat(19) }, 'password');
expectFail('password as number rejected', registerSchema, { ...validRegister, password: 12345678 }, 'password');
expectFail('missing password rejected', registerSchema, { ...validRegister, password: undefined }, 'password');

// ─────────────────────────────────────────────
console.log('\n── 4. registerSchema — name ──');

expectFail('missing name rejected', registerSchema, { ...validRegister, name: undefined }, 'name');
expectFail('empty name rejected', registerSchema, { ...validRegister, name: '' }, 'name');
expectFail('whitespace-only name rejected', registerSchema, { ...validRegister, name: '    ' }, 'name');
expectFail('name too long (101 chars) rejected', registerSchema, { ...validRegister, name: 'a'.repeat(101) }, 'name');
expectPass('name exactly 100 chars accepted', registerSchema, { ...validRegister, name: 'a'.repeat(100) });
expectFail('name with null byte rejected', registerSchema, { ...validRegister, name: 'a\u0000b' }, 'name');
expectFail('name with newline rejected', registerSchema, { ...validRegister, name: 'a\nb' }, 'name');
expectPass('Arabic name accepted', registerSchema, { ...validRegister, name: 'ياسين' });
expectPass('Malayalam name accepted', registerSchema, { ...validRegister, name: 'യാസിൻ' });
expectPass('Kannada name accepted', registerSchema, { ...validRegister, name: 'ಯಾಸೀನ್' });
expectPass('name with apostrophe accepted', registerSchema, { ...validRegister, name: "O'Brien" });
expectPass('name with hyphen accepted', registerSchema, { ...validRegister, name: 'Al-Rashid' });
expectPass('name with accented latin accepted', registerSchema, { ...validRegister, name: 'José' });

const trimName = expectPass('name is trimmed', registerSchema, { ...validRegister, name: '  Yamin  ' });
expectEq('name trim result', trimName?.name, 'Yamin');

// ─────────────────────────────────────────────
console.log('\n── 5. registerSchema — phone (REQUIRED, international) ──');

// Missing / empty
expectFail('missing phone rejected', registerSchema, { ...validRegister, phone: undefined }, 'phone');
expectFail('null phone rejected', registerSchema, { ...validRegister, phone: null }, 'phone');
expectFail('empty phone rejected', registerSchema, { ...validRegister, phone: '' }, 'phone');
expectFail('whitespace-only phone rejected', registerSchema, { ...validRegister, phone: '   ' }, 'phone');

// Asian + global formats — all must accept
expectPass('India (+91) accepted', registerSchema, { ...validRegister, phone: '+919876543210' });
expectPass('India with spaces accepted', registerSchema, { ...validRegister, phone: '+91 98765 43210' });
expectPass('UAE (+971) accepted', registerSchema, { ...validRegister, phone: '+971501234567' });
expectPass('UAE with spaces accepted', registerSchema, { ...validRegister, phone: '+971 50 123 4567' });
expectPass('Saudi (+966) accepted', registerSchema, { ...validRegister, phone: '+966501234567' });
expectPass('Bangladesh (+880) accepted', registerSchema, { ...validRegister, phone: '+8801712345678' });
expectPass('Pakistan (+92) accepted', registerSchema, { ...validRegister, phone: '+923001234567' });
expectPass('Indonesia (+62) accepted', registerSchema, { ...validRegister, phone: '+628123456789' });
expectPass('Malaysia (+60) accepted', registerSchema, { ...validRegister, phone: '+60123456789' });
expectPass('Singapore (+65) accepted', registerSchema, { ...validRegister, phone: '+6581234567' });
expectPass('Japan (+81) accepted', registerSchema, { ...validRegister, phone: '+819012345678' });
expectPass('Japan with hyphens accepted', registerSchema, { ...validRegister, phone: '+81 90-1234-5678' });
expectPass('China (+86) accepted', registerSchema, { ...validRegister, phone: '+8613812345678' });
expectPass('Korea (+82) accepted', registerSchema, { ...validRegister, phone: '+821012345678' });
expectPass('US/Canada (+1) accepted', registerSchema, { ...validRegister, phone: '+15551234567' });
expectPass('US with parens accepted', registerSchema, { ...validRegister, phone: '+1 (555) 123-4567' });
expectPass('UK (+44) accepted', registerSchema, { ...validRegister, phone: '+442079460958' });

// No country code — accepted, stored as typed-digits
expectPass('India without + accepted', registerSchema, { ...validRegister, phone: '9876543210' });
expectPass('US local without + accepted', registerSchema, { ...validRegister, phone: '5551234567' });
expectPass('local with parens/dashes accepted', registerSchema, { ...validRegister, phone: '(555) 123-4567' });

// Boundary — 8 to 15 digits after optional +
expectPass('8 digits (minimum) accepted', registerSchema, { ...validRegister, phone: '+12345678' });
expectPass('15 digits (maximum) accepted', registerSchema, { ...validRegister, phone: '+123456789012345' });
expectFail('7 digits rejected (below minimum)', registerSchema, { ...validRegister, phone: '+1234567' }, 'phone');
expectFail('16 digits rejected (above maximum)', registerSchema, { ...validRegister, phone: '+1234567890123456' }, 'phone');

// Structural failures
expectFail('letters rejected', registerSchema, { ...validRegister, phone: '+91-98765-ABC10' }, 'phone');
expectFail('double + rejected', registerSchema, { ...validRegister, phone: '++919876543210' }, 'phone');
expectFail('+ in the middle rejected', registerSchema, { ...validRegister, phone: '91+9876543210' }, 'phone');
expectFail('bare + rejected', registerSchema, { ...validRegister, phone: '+' }, 'phone');
expectFail('phone longer than 25 chars rejected', registerSchema, { ...validRegister, phone: '+91 ' + '9'.repeat(30) }, 'phone');
expectFail('phone as number rejected', registerSchema, { ...validRegister, phone: 9876543210 }, 'phone');

// Normalization transform check
const phoneNormalized = expectPass('+91 98765 43210 normalizes', registerSchema, {
  ...validRegister,
  phone: '+91 98765 43210',
});
expectEq('+91 98765 43210 → +919876543210', phoneNormalized?.phone, '+919876543210');

const phoneUae = expectPass('+971 50 123 4567 normalizes', registerSchema, {
  ...validRegister,
  phone: '+971 50 123 4567',
});
expectEq('+971 50 123 4567 → +971501234567', phoneUae?.phone, '+971501234567');

const phoneLocal = expectPass('local without + preserved without +', registerSchema, {
  ...validRegister,
  phone: '9876543210',
});
expectEq('9876543210 stays 9876543210 (no + added)', phoneLocal?.phone, '9876543210');

const phoneParens = expectPass('US parens normalize to digits', registerSchema, {
  ...validRegister,
  phone: '(555) 123-4567',
});
expectEq('(555) 123-4567 → 5551234567', phoneParens?.phone, '5551234567');

const phoneDots = expectPass('dots stripped', registerSchema, {
  ...validRegister,
  phone: '+91.98765.43210',
});
expectEq('+91.98765.43210 → +919876543210', phoneDots?.phone, '+919876543210');

// ─────────────────────────────────────────────
console.log('\n── 6. registerSchema — gender (OPTIONAL, 3 values) ──');

expectPass('gender missing accepted', registerSchema, { ...validRegister, gender: undefined });
expectPass('gender "male" accepted', registerSchema, { ...validRegister, gender: 'male' });
expectPass('gender "female" accepted', registerSchema, { ...validRegister, gender: 'female' });
expectPass('gender "other" accepted', registerSchema, { ...validRegister, gender: 'other' });
expectFail('gender "Male" (capitalized) rejected', registerSchema, { ...validRegister, gender: 'Male' }, 'gender');
expectFail('gender "OTHER" (uppercase) rejected', registerSchema, { ...validRegister, gender: 'OTHER' }, 'gender');
expectFail('gender "prefer not to say" rejected', registerSchema, { ...validRegister, gender: 'prefer not to say' }, 'gender');
expectFail('gender empty string rejected', registerSchema, { ...validRegister, gender: '' }, 'gender');
expectFail('gender as number rejected', registerSchema, { ...validRegister, gender: 1 }, 'gender');

// ─────────────────────────────────────────────
console.log('\n── 7. registerSchema — DOB (OPTIONAL, DD-MM-YYYY on wire) ──');

expectPass('DOB missing accepted', registerSchema, { ...validRegister, dob: undefined });
expectPass('valid DD-MM-YYYY DOB accepted', registerSchema, { ...validRegister, dob: '15-01-1995' });
expectFail('DOB in ISO format (YYYY-MM-DD) rejected', registerSchema, { ...validRegister, dob: '1995-01-15' }, 'dob');
expectFail('DOB with slashes rejected', registerSchema, { ...validRegister, dob: '15/01/1995' }, 'dob');
expectFail('DOB without leading zeros rejected', registerSchema, { ...validRegister, dob: '1-1-1995' }, 'dob');
expectFail('DOB Feb 30 rejected (invalid calendar date)', registerSchema, { ...validRegister, dob: '30-02-1995' }, 'dob');
expectFail('DOB Apr 31 rejected', registerSchema, { ...validRegister, dob: '31-04-1995' }, 'dob');
expectFail('DOB month 13 rejected', registerSchema, { ...validRegister, dob: '01-13-1995' }, 'dob');
expectFail('DOB day 32 rejected', registerSchema, { ...validRegister, dob: '32-01-1995' }, 'dob');
expectFail('DOB future date rejected', registerSchema, { ...validRegister, dob: '01-01-2099' }, 'dob');
expectFail('DOB too young (age 5) rejected', registerSchema, { ...validRegister, dob: '01-01-2021' }, 'dob');
expectPass('DOB age exactly 13 accepted', registerSchema, { ...validRegister, dob: '01-01-2013' });
expectFail('DOB too old (year 1700) rejected', registerSchema, { ...validRegister, dob: '01-01-1700' }, 'dob');
expectFail('DOB as number rejected', registerSchema, { ...validRegister, dob: 19950115 }, 'dob');

// ─────────────────────────────────────────────
console.log('\n── 7b. registerSchema — DOB transforms to ISO internally ──');

const dobTransformed = expectPass('DD-MM-YYYY input transforms to ISO', registerSchema, {
  ...validRegister,
  dob: '15-01-1995',
});
expectEq('15-01-1995 → 1995-01-15', dobTransformed?.dob, '1995-01-15');

const dobLeapYear = expectPass('leap-year Feb 29 accepted', registerSchema, {
  ...validRegister,
  dob: '29-02-2000',
});
expectEq('29-02-2000 → 2000-02-29', dobLeapYear?.dob, '2000-02-29');

expectFail('non-leap-year Feb 29 rejected', registerSchema, {
  ...validRegister,
  dob: '29-02-1999',
}, 'dob');

const dobSingleDigits = expectPass('single-digit day/month padded on output', registerSchema, {
  ...validRegister,
  dob: '05-03-1995',
});
expectEq('05-03-1995 → 1995-03-05', dobSingleDigits?.dob, '1995-03-05');

// ─────────────────────────────────────────────
console.log('\n── 8. registerSchema — turnstile ──');

expectFail('missing turnstile rejected', registerSchema, { ...validRegister, turnstileToken: undefined }, 'turnstileToken');
expectFail('empty turnstile rejected', registerSchema, { ...validRegister, turnstileToken: '' }, 'turnstileToken');
expectFail('turnstile too long rejected', registerSchema, { ...validRegister, turnstileToken: 'a'.repeat(4097) }, 'turnstileToken');
expectPass('turnstile at 4096 accepted', registerSchema, { ...validRegister, turnstileToken: 'a'.repeat(4096) });

// ─────────────────────────────────────────────
console.log('\n── 9. registerSchema — unknown fields stripped ──');

const withExtra = expectPass('extra field does not fail', registerSchema, {
  ...validRegister,
  role: 'ADMIN',
  isAdmin: true,
});
expectEq('role not in output (silent strip)', withExtra && 'role' in withExtra, false);
expectEq('isAdmin not in output (silent strip)', withExtra && 'isAdmin' in withExtra, false);

// ─────────────────────────────────────────────
console.log('\n── 10. loginSchema ──');

expectPass('valid login accepted', loginSchema, {
  email: 'yamin@example.com',
  password: 'anything-nonempty',
  turnstileToken: 'tok',
});
expectPass('short password accepted at login (policy change tolerance)', loginSchema, {
  email: 'yamin@example.com',
  password: 'old1',
  turnstileToken: 'tok',
});
expectFail('empty password rejected at login', loginSchema, {
  email: 'yamin@example.com',
  password: '',
  turnstileToken: 'tok',
}, 'password');
expectFail('missing turnstile rejected at login', loginSchema, {
  email: 'yamin@example.com',
  password: 'x',
}, 'turnstileToken');
expectFail('missing email rejected at login', loginSchema, {
  password: 'x',
  turnstileToken: 'tok',
}, 'email');

// ─────────────────────────────────────────────
console.log('\n── 11. verifyEmailSchema ──');

expectPass('6-digit OTP accepted', verifyEmailSchema, { otp: '483291' });
expectPass('OTP with leading zero accepted', verifyEmailSchema, { otp: '000042' });
expectFail('5-digit OTP rejected', verifyEmailSchema, { otp: '12345' }, 'otp');
expectFail('7-digit OTP rejected', verifyEmailSchema, { otp: '1234567' }, 'otp');
expectFail('non-numeric OTP rejected', verifyEmailSchema, { otp: 'abc123' }, 'otp');
expectFail('OTP as number rejected (leading zero preservation)', verifyEmailSchema, { otp: 123456 }, 'otp');
expectFail('missing OTP rejected', verifyEmailSchema, {}, 'otp');

// ─────────────────────────────────────────────
console.log('\n── 12. resendVerificationSchema ──');

expectPass('empty object accepted', resendVerificationSchema, {});
expectPass('extra field stripped', resendVerificationSchema, { email: 'attacker@evil.com' });

// ─────────────────────────────────────────────
console.log('\n── 13. forgotPasswordSchema ──');

expectPass('valid forgot-password accepted', forgotPasswordSchema, {
  email: 'yamin@example.com',
  turnstileToken: 'tok',
});
expectFail('missing turnstile rejected', forgotPasswordSchema, {
  email: 'yamin@example.com',
}, 'turnstileToken');
expectFail('invalid email rejected', forgotPasswordSchema, {
  email: 'not-an-email',
  turnstileToken: 'tok',
}, 'email');

// ─────────────────────────────────────────────
console.log('\n── 14. resetPasswordSchema ──');

const validToken = 'a'.repeat(64);
expectPass('valid reset payload accepted', resetPasswordSchema, {
  token: validToken,
  newPassword: 'newsecurepass',
});
expectFail('reset token too short rejected', resetPasswordSchema, {
  token: 'a'.repeat(63),
  newPassword: 'newsecurepass',
}, 'token');
expectFail('reset token too long rejected', resetPasswordSchema, {
  token: 'a'.repeat(65),
  newPassword: 'newsecurepass',
}, 'token');
expectFail('reset token uppercase rejected (case-sensitive)', resetPasswordSchema, {
  token: 'A'.repeat(64),
  newPassword: 'newsecurepass',
}, 'token');
expectFail('reset token non-hex rejected', resetPasswordSchema, {
  token: 'z'.repeat(64),
  newPassword: 'newsecurepass',
}, 'token');
expectFail('new password too short rejected', resetPasswordSchema, {
  token: validToken,
  newPassword: 'short',
}, 'newPassword');

// ─────────────────────────────────────────────
console.log('\n── 15. googleAuthSchema ──');

expectPass('valid google payload accepted', googleAuthSchema, {
  idToken: 'eyJhbGciOiJSUzI1NiJ9.payload.signature',
});
expectFail('missing idToken rejected', googleAuthSchema, {}, 'idToken');
expectFail('empty idToken rejected', googleAuthSchema, { idToken: '' }, 'idToken');
expectFail('idToken too long rejected', googleAuthSchema, { idToken: 'a'.repeat(4097) }, 'idToken');
const googleExtra = expectPass('extra client-supplied name is stripped', googleAuthSchema, {
  idToken: 'eyJ.eyJ.sig',
  name: 'Attacker',
  email: 'attacker@evil.com',
});
expectEq('name not in output (silent strip)', googleExtra && 'name' in googleExtra, false);
expectEq('email not in output (silent strip)', googleExtra && 'email' in googleExtra, false);

// ─────────────────────────────────────────────
console.log('\n── 16. updateProfileSchema ──');

expectPass('empty update accepted (no-op)', updateProfileSchema, {});
expectPass('name-only update accepted', updateProfileSchema, { name: 'New Name' });
expectPass('gender-only update accepted (male)', updateProfileSchema, { gender: 'male' });
expectPass('gender-only update accepted (female)', updateProfileSchema, { gender: 'female' });
expectPass('gender-only update accepted (other)', updateProfileSchema, { gender: 'other' });
expectPass('dob-only update accepted', updateProfileSchema, { dob: '15-06-2000' });
expectPass('phone-only update accepted (India)', updateProfileSchema, { phone: '+919876543210' });
expectPass('phone-only update accepted (UAE)', updateProfileSchema, { phone: '+971 50 123 4567' });
expectPass('phone set to null accepted (clear)', updateProfileSchema, { phone: null });
expectPass('phone set to empty string accepted (clear)', updateProfileSchema, { phone: '' });
expectFail('invalid name rejected', updateProfileSchema, { name: 'a'.repeat(101) }, 'name');
expectFail('invalid gender rejected', updateProfileSchema, { gender: 'other2' }, 'gender');
expectFail('future dob rejected', updateProfileSchema, { dob: '01-01-2099' }, 'dob');
expectFail('ISO dob rejected (wire is DD-MM-YYYY)', updateProfileSchema, { dob: '2000-06-15' }, 'dob');
expectFail('malformed phone rejected', updateProfileSchema, { phone: 'abc' }, 'phone');
expectFail('too-short phone rejected', updateProfileSchema, { phone: '+91' }, 'phone');

const phoneResult = expectPass('phone empty string → null (clear)', updateProfileSchema, { phone: '' });
expectEq('phone empty transformed to null', phoneResult?.phone, null);

const phoneNullResult = expectPass('phone null stays null (clear)', updateProfileSchema, { phone: null });
expectEq('phone null preserved as null', phoneNullResult?.phone, null);

const phoneAbsent = expectPass('phone absent → key omitted', updateProfileSchema, {});
expectEq('absent phone not in output', 'phone' in (phoneAbsent ?? {}), false);

const phoneTrimResult = expectPass('phone trimmed + normalized', updateProfileSchema, { phone: '  +91 98765 43210  ' });
expectEq('trim + strip → +919876543210', phoneTrimResult?.phone, '+919876543210');

const updateDob = expectPass('update dob transforms to ISO', updateProfileSchema, { dob: '15-06-2000' });
expectEq('15-06-2000 → 2000-06-15', updateDob?.dob, '2000-06-15');

// ─────────────────────────────────────────────
console.log('\n── 16b. updateProfileSchema — bio ──');

expectPass('bio-only update accepted', updateProfileSchema, { bio: 'Studying Fiqh' });
expectPass('bio null clears', updateProfileSchema, { bio: null });
expectPass('bio empty string clears', updateProfileSchema, { bio: '' });
expectPass('bio exactly 200 chars accepted', updateProfileSchema, { bio: 'a'.repeat(200) });
expectFail('bio 201 chars rejected', updateProfileSchema, { bio: 'a'.repeat(201) }, 'bio');
expectFail('bio with < rejected', updateProfileSchema, { bio: 'hi <b>there</b>' }, 'bio');
expectFail('bio with > rejected', updateProfileSchema, { bio: 'a > b' }, 'bio');
expectFail('bio with null byte rejected', updateProfileSchema, { bio: 'a\u0000b' }, 'bio');
expectPass('bio with newline accepted', updateProfileSchema, { bio: 'Line 1\nLine 2' });
expectPass('bio with Arabic accepted', updateProfileSchema, { bio: 'طالب علم' });
expectPass('bio with emoji accepted', updateProfileSchema, { bio: 'Learning 📚' });

const bioNullResult = expectPass('bio null stays null', updateProfileSchema, { bio: null });
expectEq('bio null preserved', bioNullResult?.bio, null);

const bioEmptyResult = expectPass('bio empty string → null', updateProfileSchema, { bio: '' });
expectEq('bio empty transformed to null', bioEmptyResult?.bio, null);

const bioAbsent = expectPass('bio absent → key omitted', updateProfileSchema, {});
expectEq('absent bio not in output', 'bio' in (bioAbsent ?? {}), false);

const bioTrimResult = expectPass('bio is trimmed', updateProfileSchema, { bio: '  hello  ' });
expectEq('bio trim result', bioTrimResult?.bio, 'hello');

// ─────────────────────────────────────────────
console.log('\n── 17. Cross-schema consistency ──');

const badEmail = 'not-an-email';
expectFail('register rejects bad email', registerSchema, { ...validRegister, email: badEmail }, 'email');
expectFail('login rejects bad email', loginSchema, { email: badEmail, password: 'x', turnstileToken: 't' }, 'email');
expectFail('forgot rejects bad email', forgotPasswordSchema, { email: badEmail, turnstileToken: 't' }, 'email');

const shortPw = 'short';
expectFail('register rejects short password', registerSchema, { ...validRegister, password: shortPw }, 'password');
expectFail('reset rejects short newPassword', resetPasswordSchema, { token: validToken, newPassword: shortPw }, 'newPassword');

// ─────────────────────────────────────────────
console.log('\n══════════════════════════════════════════════════════════');
console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
console.log('══════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
