import 'dotenv/config';
import { prisma } from '../lib/prisma.js';
import {
  getActiveKhatam,
  startKhatam,
  updateKhatamProgress,
  completeKhatam,
  KhatamError,
} from './khatam.service.js';

// ═══════════════════════════════════════════════════════════════
// Harness
// ═══════════════════════════════════════════════════════════════

let passed = 0;
let failed = 0;
const fmt = (n: number): string => n.toString().padStart(2, '0');
const pass = (label: string): void => { passed++; console.log(`[${fmt(passed + failed)}] PASS  ${label}`); };
const fail = (label: string, detail: string): void => { failed++; console.log(`[${fmt(passed + failed)}] FAIL  ${label} — ${detail}`); };

const expectOk = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
  try { await fn(); pass(label); }
  catch (err) { fail(label, `threw ${(err as Error).name}: ${(err as Error).message}`); }
};

const expectErr = async (label: string, fn: () => Promise<unknown>, code?: KhatamError['code']): Promise<void> => {
  try { await fn(); fail(label, 'expected throw, got none'); }
  catch (err) {
    if (!(err instanceof KhatamError)) { fail(label, `wrong class: ${(err as Error).name}`); return; }
    if (code && err.code !== code) { fail(label, `expected ${code}, got ${err.code}`); return; }
    pass(label);
  }
};

const expectEq = (label: string, actual: unknown, expected: unknown): void => {
  if (actual === expected) pass(label);
  else fail(label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const expectTruthy = (label: string, value: unknown): void => {
  if (value) pass(label); else fail(label, `expected truthy, got ${JSON.stringify(value)}`);
};

// ─── Test users ──────────────────────────────────────────────
const PREFIX = '__test_khatam_';

const cleanup = async (): Promise<void> => {
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
};

const makeUser = async (label: string): Promise<string> => {
  const email = `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const u = await prisma.user.create({
    data: { email, provider: 'email', emailVerified: true },
    select: { id: true },
  });
  return u.id;
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' khatam.service adversarial suite');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();

  // ─── 1. getActiveKhatam — no khatam ─────────────────────────
  console.log('── 1. getActiveKhatam — empty state ──');
  {
    const userId = await makeUser('empty');
    const result = await getActiveKhatam(userId);
    expectEq('no khatam → null', result, null);
  }

  // ─── 2. startKhatam — happy path ────────────────────────────
  console.log('\n── 2. startKhatam — happy path ──');
  {
    const userId = await makeUser('start-ok');
    const k = await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    expectTruthy('returns id', k.id);
    expectEq('targetJuz stored', k.targetJuz, 30);
    expectEq('targetDays stored', k.targetDays, 30);
    expectEq('completedJuz starts at 0', k.completedJuz, 0);
    expectEq('currentJuz starts at 1', k.currentJuz, 1);
    expectEq('completedAt null', k.completedAt, null);
    expectTruthy('startedAt set', k.startedAt);
  }
  {
    const userId = await makeUser('start-60-90');
    const k = await startKhatam({ userId, targetJuz: 60, targetDays: 90 });
    expectEq('60 juz target stored', k.targetJuz, 60);
    expectEq('90 days target stored', k.targetDays, 90);
  }
  {
    const userId = await makeUser('start-90-60');
    const k = await startKhatam({ userId, targetJuz: 90, targetDays: 60 });
    expectEq('90/60 combination accepted', k.targetJuz, 90);
    expectEq('targetDays 60', k.targetDays, 60);
  }

  // ─── 3. startKhatam — validation ───────────────────────────
  console.log('\n── 3. startKhatam — validation ──');
  {
    const userId = await makeUser('start-bad-juz');
    await expectErr('targetJuz 15 → INVALID_TARGET_JUZ',
      () => startKhatam({ userId, targetJuz: 15, targetDays: 30 }),
      'INVALID_TARGET_JUZ');
  }
  {
    const userId = await makeUser('start-bad-juz-0');
    await expectErr('targetJuz 0 → INVALID_TARGET_JUZ',
      () => startKhatam({ userId, targetJuz: 0, targetDays: 30 }),
      'INVALID_TARGET_JUZ');
  }
  {
    const userId = await makeUser('start-bad-days');
    await expectErr('targetDays 45 → INVALID_TARGET_DAYS',
      () => startKhatam({ userId, targetJuz: 30, targetDays: 45 }),
      'INVALID_TARGET_DAYS');
  }

  // ─── 4. startKhatam — one active at a time ─────────────────
  console.log('\n── 4. startKhatam — one active ──');
  {
    const userId = await makeUser('double-start');
    await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    await expectErr('second start while active → KHATAM_ALREADY_ACTIVE',
      () => startKhatam({ userId, targetJuz: 60, targetDays: 60 }),
      'KHATAM_ALREADY_ACTIVE');
  }
  {
    // After completion, user can start a new one
    const userId = await makeUser('start-after-complete');
    await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    await completeKhatam(userId);
    const second = await startKhatam({ userId, targetJuz: 60, targetDays: 60 });
    expectEq('new khatam after complete', second.targetJuz, 60);
  }

  // ─── 5. updateKhatamProgress — happy ───────────────────────
  console.log('\n── 5. updateKhatamProgress — happy ──');
  {
    const userId = await makeUser('progress');
    await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    const p1 = await updateKhatamProgress({ userId, completedJuz: 3 });
    expectEq('completedJuz updated', p1.completedJuz, 3);
    expectEq('currentJuz untouched', p1.currentJuz, 1);
    const p2 = await updateKhatamProgress({ userId, currentJuz: 4 });
    expectEq('currentJuz updated', p2.currentJuz, 4);
    expectEq('completedJuz preserved', p2.completedJuz, 3);
    const p3 = await updateKhatamProgress({ userId, lastPage: 100 });
    expectEq('lastPage updated', p3.lastPage, 100);
  }
  {
    const userId = await makeUser('progress-multi');
    await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    const k = await updateKhatamProgress({ userId, completedJuz: 5, currentJuz: 6, lastPage: 20 });
    expectEq('completedJuz', k.completedJuz, 5);
    expectEq('currentJuz', k.currentJuz, 6);
    expectEq('lastPage', k.lastPage, 20);
  }

  // ─── 6. updateKhatamProgress — bounds ──────────────────────
  console.log('\n── 6. updateKhatamProgress — bounds ──');
  {
    const userId = await makeUser('bounds');
    await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    await expectErr('completedJuz -1 → error',
      () => updateKhatamProgress({ userId, completedJuz: -1 }), 'INVALID_PROGRESS');
    await expectErr('completedJuz 31 (over target) → error',
      () => updateKhatamProgress({ userId, completedJuz: 31 }), 'INVALID_PROGRESS');
    await expectErr('currentJuz 0 → error',
      () => updateKhatamProgress({ userId, currentJuz: 0 }), 'INVALID_PROGRESS');
    await expectErr('currentJuz 31 → error',
      () => updateKhatamProgress({ userId, currentJuz: 31 }), 'INVALID_PROGRESS');
    await expectErr('lastPage 0 → error',
      () => updateKhatamProgress({ userId, lastPage: 0 }), 'INVALID_PROGRESS');
    await expectErr('lastPage 605 → error',
      () => updateKhatamProgress({ userId, lastPage: 605 }), 'INVALID_PROGRESS');
    await expectErr('no fields → error',
      () => updateKhatamProgress({ userId }), 'INVALID_PROGRESS');
  }
  {
    // Boundary: 1 and 604 are valid; 30 is the max currentJuz
    const userId = await makeUser('bounds-edge');
    await startKhatam({ userId, targetJuz: 90, targetDays: 90 });
    const atMin = await updateKhatamProgress({ userId, lastPage: 1 });
    expectEq('lastPage 1 accepted', atMin.lastPage, 1);
    const atMax = await updateKhatamProgress({ userId, lastPage: 604 });
    expectEq('lastPage 604 accepted', atMax.lastPage, 604);
    const juzMax = await updateKhatamProgress({ userId, currentJuz: 30 });
    expectEq('currentJuz 30 accepted', juzMax.currentJuz, 30);
  }
  {
    // completedJuz for 90-target can go up to 90
    const userId = await makeUser('bounds-90');
    await startKhatam({ userId, targetJuz: 90, targetDays: 90 });
    const k = await updateKhatamProgress({ userId, completedJuz: 45 });
    expectEq('completedJuz 45 valid for 90 target', k.completedJuz, 45);
    await expectErr('completedJuz 91 → error',
      () => updateKhatamProgress({ userId, completedJuz: 91 }), 'INVALID_PROGRESS');
  }

  // ─── 7. updateKhatamProgress — no active ───────────────────
  console.log('\n── 7. updateKhatamProgress — no active ──');
  {
    const userId = await makeUser('no-active');
    await expectErr('no active → KHATAM_NOT_FOUND',
      () => updateKhatamProgress({ userId, completedJuz: 1 }),
      'KHATAM_NOT_FOUND');
  }

  // ─── 8. completeKhatam ─────────────────────────────────────
  console.log('\n── 8. completeKhatam ──');
  {
    const userId = await makeUser('complete');
    await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    const k = await completeKhatam(userId);
    expectTruthy('completedAt set', k.completedAt);
    expectEq('completedAt is ISO string', typeof k.completedAt, 'string');
    const active = await getActiveKhatam(userId);
    expectEq('after complete: active is null', active, null);
  }
  {
    const userId = await makeUser('complete-idem');
    await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    const first = await completeKhatam(userId);
    const second = await completeKhatam(userId);
    expectEq('second complete returns same khatam', second.id, first.id);
    expectEq('completedAt preserved', second.completedAt, first.completedAt);
  }
  {
    const userId = await makeUser('complete-none');
    await expectErr('no khatam at all → KHATAM_NOT_FOUND',
      () => completeKhatam(userId), 'KHATAM_NOT_FOUND');
  }

  // ─── 9. User isolation ─────────────────────────────────────
  console.log('\n── 9. User isolation ──');
  {
    const userA = await makeUser('iso-a');
    const userB = await makeUser('iso-b');
    await startKhatam({ userId: userA, targetJuz: 30, targetDays: 30 });
    const bActive = await getActiveKhatam(userB);
    expectEq('user B sees no khatam', bActive, null);
    await expectErr('user B cannot patch user A\'s progress',
      () => updateKhatamProgress({ userId: userB, completedJuz: 5 }),
      'KHATAM_NOT_FOUND');
  }

  // ─── 10. Full lifecycle ────────────────────────────────────
  console.log('\n── 10. Full lifecycle ──');
  {
    const userId = await makeUser('lifecycle');
    const started = await startKhatam({ userId, targetJuz: 30, targetDays: 30 });
    expectEq('start: completedAt null', started.completedAt, null);
    expectEq('start: lastPage null', started.lastPage, null);

    await updateKhatamProgress({ userId, completedJuz: 10, currentJuz: 11, lastPage: 200 });
    await updateKhatamProgress({ userId, completedJuz: 20 });
    await updateKhatamProgress({ userId, completedJuz: 30, currentJuz: 30, lastPage: 604 });

    const done = await completeKhatam(userId);
    expectEq('final completedJuz', done.completedJuz, 30);
    expectEq('final lastPage', done.lastPage, 604);
    expectTruthy('final completedAt set', done.completedAt);

    const noActive = await getActiveKhatam(userId);
    expectEq('no active after complete', noActive, null);

    const next = await startKhatam({ userId, targetJuz: 90, targetDays: 90 });
    expectEq('new cycle target', next.targetJuz, 90);
    expectEq('new cycle fresh progress', next.completedJuz, 0);
    expectEq('new cycle fresh page', next.lastPage, null);
  }
  // ─── 11. Error class ───────────────────────────────────────
  console.log('\n── 11. KhatamError ──');
  {
    const e = new KhatamError('KHATAM_ALREADY_ACTIVE', 'msg');
    expectEq('has code', e.code, 'KHATAM_ALREADY_ACTIVE');
    expectEq('name', e.name, 'KhatamError');
    expectEq('instanceof Error', e instanceof Error, true);
  }

  console.log('\n══════════════════════════════════════════════════════════');
  console.log(` ${passed} passed, ${failed} failed, ${passed + failed} total`);
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();
  await prisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
};

main().catch(async (err) => {
  console.error('Suite crashed:', err);
  try { await cleanup(); } catch { /* ignore */ }
  try { await prisma.$disconnect(); } catch { /* ignore */ }
  process.exit(1);
});
