import 'dotenv/config';
import { prisma } from '../lib/prisma.js';
import {
  listScholars,
  getScholarById,
  followScholar,
  unfollowScholar,
  ScholarError,
} from './scholar.service.js';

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

const expectErr = async (label: string, fn: () => Promise<unknown>, code?: ScholarError['code']): Promise<void> => {
  try { await fn(); fail(label, 'expected throw, got none'); }
  catch (err) {
    if (!(err instanceof ScholarError)) { fail(label, `wrong class: ${(err as Error).name}`); return; }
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

const expectIncludes = (label: string, arr: unknown[], value: unknown): void => {
  if (arr.includes(value)) pass(label);
  else fail(label, `expected array to include ${JSON.stringify(value)}`);
};

// ─── Fixtures ────────────────────────────────────────────────
const PREFIX = 'Test list';

const cleanup = async (): Promise<void> => {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: PREFIX } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  if (ids.length > 0) {
    // Articles have no cascade on User — delete them first so the
    // user delete does not trip the FK constraint. Production policy:
    // deleting a user must NEVER silently delete their articles.
    await prisma.article.deleteMany({ where: { authorId: { in: ids } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
};

const makeUser = async (label: string, overrides: Record<string, unknown> = {}): Promise<string> => {
  const email = `${PREFIX}${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const u = await prisma.user.create({
    data: { email, provider: 'email', emailVerified: true, name: `Test ${label}`, ...overrides },
    select: { id: true },
  });
  return u.id;
};

const makeScholar = async (label: string, overrides: Record<string, unknown> = {}): Promise<string> => {
  return makeUser(label, {
    role: 'SCHOLAR',
    scholarStatus: 'APPROVED',
    bio: `Bio for ${label}`,
    ...overrides,
  });
};

const makeCategory = async (): Promise<string> => {
  const slug = `${PREFIX}cat_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const c = await prisma.category.create({
    data: { name: 'Test Cat', slug, order: 99 },
    select: { id: true },
  });
  return c.id;
};

const makeArticle = async (
  authorId: string,
  categoryId: string,
  overrides: Record<string, unknown> = {}
): Promise<string> => {
  const slug = `${PREFIX}art_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const a = await prisma.article.create({
    data: {
      title: 'Test Article',
      slug,
      authorId,
      categoryId,
      contentJson: { type: 'doc', content: [] },
      status: 'PUBLISHED',
      publishedAt: new Date(),
      ...overrides,
    },
    select: { id: true },
  });
  return a.id;
};

// ═══════════════════════════════════════════════════════════════
// Run
// ═══════════════════════════════════════════════════════════════

const main = async (): Promise<void> => {
  console.log('\n══════════════════════════════════════════════════════════');
  console.log(' scholar.service adversarial suite');
  console.log('══════════════════════════════════════════════════════════\n');

  await cleanup();

  // ─── 1. listScholars — filtering ───────────────────────────
  console.log('── 1. listScholars — filtering ──');
  const scholarA = await makeScholar('listA');
  const scholarB = await makeScholar('listB');
  const normalUser = await makeUser('listNormal');
  const pendingScholar = await makeUser('listPending', {
    role: 'SCHOLAR',
    scholarStatus: 'PENDING',
  });
  const rejectedScholar = await makeUser('listRejected', {
    role: 'SCHOLAR',
    scholarStatus: 'REJECTED',
  });
  {
    const result = await listScholars({ page: 1, limit: 50, q: 'Test list' });
    const ids = result.items.map((s) => s.id);
    expectIncludes('includes approved scholar A', ids, scholarA);
    expectIncludes('includes approved scholar B', ids, scholarB);
    if (ids.includes(normalUser)) fail('excludes normal user', 'was included');
    else pass('excludes normal user');
    if (ids.includes(pendingScholar)) fail('excludes pending scholar', 'was included');
    else pass('excludes pending scholar');
    if (ids.includes(rejectedScholar)) fail('excludes rejected scholar', 'was included');
    else pass('excludes rejected scholar');
  }

  // ─── 2. listScholars — search ──────────────────────────────
  console.log('\n── 2. listScholars — search ──');
  {
    const result = await listScholars({ page: 1, limit: 50, q: 'Test listA' });
    const ids = result.items.map((s) => s.id);
    expectIncludes('name search matches', ids, scholarA);
    if (ids.includes(scholarB)) fail('name search excludes non-match', 'was included');
    else pass('name search excludes non-match');
  }
  {
    const result = await listScholars({ page: 1, limit: 50, q: 'NOT_A_NAME_XYZ' });
    expectEq('no matches → empty items', result.items.length, 0);
    expectEq('no matches → total 0', result.pagination.total, 0);
  }

  // ─── 3. listScholars — pagination ──────────────────────────
  console.log('\n── 3. listScholars — pagination ──');
  {
    const page1 = await listScholars({ page: 1, limit: 1, q: 'Test list' });
    expectEq('page 1 has 1 item', page1.items.length, 1);
    expectEq('pagination.page echoed', page1.pagination.page, 1);
    expectEq('pagination.limit echoed', page1.pagination.limit, 1);
    expectTruthy('hasMore true when more exist', page1.pagination.hasMore);
  }
  {
    const limitAboveMax = await listScholars({ page: 1, limit: 999, q: 'Test list' });
    expectEq('limit capped at 50', limitAboveMax.pagination.limit, 50);
  }
  {
    const pageBelowMin = await listScholars({ page: -5, limit: 20, q: 'Test list' });
    expectEq('page clamped to 1', pageBelowMin.pagination.page, 1);
  }

  // ─── 4. listScholars — response shape ──────────────────────
  console.log('\n── 4. listScholars — response shape ──');
  {
    const result = await listScholars({ page: 1, limit: 50, q: 'Test list' });
    const s = result.items.find((i) => i.id === scholarA);
    expectTruthy('found scholar A', s);
    if (s) {
      expectEq('isVerifiedScholar true', s.isVerifiedScholar, true);
      expectTruthy('has id', s.id);
      expectTruthy('has name', s.name);
      expectEq('no email leak', 'email' in s, false);
      expectEq('no phone leak', 'phone' in s, false);
      expectEq('no gender leak', 'gender' in s, false);
      expectEq('no dob leak', 'dob' in s, false);
      expectEq('no role leak', 'role' in s, false);
      expectEq('no scholarStatus leak', 'scholarStatus' in s, false);
    }
  }

  // ─── 5. listScholars — articleCount ────────────────────────
  console.log('\n── 5. listScholars — articleCount ──');
  {
    const catId = await makeCategory();
    await makeArticle(scholarA, catId);
    await makeArticle(scholarA, catId);
    await makeArticle(scholarA, catId, { status: 'DRAFT', publishedAt: null });
    const result = await listScholars({ page: 1, limit: 50, q: 'Test list' });
    const s = result.items.find((i) => i.id === scholarA);
    expectEq('articleCount = 2 (published only)', s?.articleCount, 2);
  }

  // ─── 6. getScholarById — happy path ────────────────────────
  console.log('\n── 6. getScholarById — happy path ──');
  const catId = await makeCategory();
  // Reset scholarA articles
  await prisma.article.deleteMany({ where: { authorId: scholarA } });
  await makeArticle(scholarA, catId, { likeCount: 10, viewCount: 100 });
  await makeArticle(scholarA, catId, { likeCount: 20, viewCount: 200 });
  await makeArticle(scholarA, catId, { likeCount: 5, viewCount: 50 });
  {
    const profile = await getScholarById(scholarA, null);
    expectEq('returns correct id', profile.id, scholarA);
    expectEq('isVerifiedScholar true', profile.isVerifiedScholar, true);
    expectEq('articleCount = 3', profile.articleCount, 3);
    expectEq('totalLikes = 35', profile.totalLikes, 35);
    expectEq('totalViews = 350', profile.totalViews, 350);
    expectTruthy('joinedAt present', profile.joinedAt);
    expectEq('bio present', profile.bio, 'Bio for listA');
    expectEq('followerCount 0', profile.followerCount, 0);
    expectEq('isFollowing false (anonymous)', profile.isFollowing, false);
    expectEq('recentArticles length 3', profile.recentArticles.length, 3);
    expectEq('askMoulana.answered 0', profile.askMoulana.answered, 0);
    expectEq('askMoulana.averageResponseHours null', profile.askMoulana.averageResponseHours, null);
  }

    // ─── 7. getScholarById — recent articles capped ────────────
    console.log('\n── 7. getScholarById — recent articles ──');
    {
      // Add 3 more so total is 6; recentArticles should cap at 5
      await makeArticle(scholarA, catId, { likeCount: 1, viewCount: 10 });
      await makeArticle(scholarA, catId, { likeCount: 1, viewCount: 10 });
      await makeArticle(scholarA, catId, { likeCount: 1, viewCount: 10 });
      const profile = await getScholarById(scholarA, null);
      expectEq('articleCount 6', profile.articleCount, 6);
      expectEq('recentArticles capped at 5', profile.recentArticles.length, 5);
    }

  // ─── 8. getScholarById — trending article ──────────────────
  console.log('\n── 8. getScholarById — trending ──');
  {
    const profile = await getScholarById(scholarA, null);
    expectTruthy('trending article found', profile.trendingArticle);
    expectEq('trending is highest likes', profile.trendingArticle?.likeCount, 20);
  }

  // ─── 9. getScholarById — no trending when stale ────────────
  console.log('\n── 9. getScholarById — no recent trending ──');
  {
    const staleScholar = await makeScholar('stale');
    const oldDate = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    await makeArticle(staleScholar, catId, {
      publishedAt: oldDate,
      likeCount: 100,
      viewCount: 500,
    });
    const profile = await getScholarById(staleScholar, null);
    expectEq('trendingArticle null (no recent pub)', profile.trendingArticle, null);
    expectEq('articleCount still 1', profile.articleCount, 1);
  }

  // ─── 10. getScholarById — not found cases ──────────────────
  console.log('\n── 10. getScholarById — not found ──');
  {
    await expectErr('normal user id → SCHOLAR_NOT_FOUND',
      () => getScholarById(normalUser, null), 'SCHOLAR_NOT_FOUND');
    await expectErr('pending scholar id → SCHOLAR_NOT_FOUND',
      () => getScholarById(pendingScholar, null), 'SCHOLAR_NOT_FOUND');
    await expectErr('random id → SCHOLAR_NOT_FOUND',
      () => getScholarById('doesnotexist999', null), 'SCHOLAR_NOT_FOUND');
  }

  // ─── 11. getScholarById — badges ───────────────────────────
  console.log('\n── 11. getScholarById — badges ──');
  {
    const p = await getScholarById(scholarA, null);
    // scholarA has 6 articles, 36 likes, 360 views — none of the thresholds met
    expectEq('no badges for small scholar', p.badges.length, 0);
  }
  {
    const bigScholar = await makeScholar('big');
    for (let i = 0; i < 10; i++) {
      await makeArticle(bigScholar, catId, {
        likeCount: 60,
        viewCount: 600,
      });
    }
    // 10 articles, 600 likes, 6000 views
    const p = await getScholarById(bigScholar, null);
    const badgeIds = p.badges.map((b) => b.id);
    expectIncludes('prolific_writer earned', badgeIds, 'prolific_writer');
    expectIncludes('widely_read earned', badgeIds, 'widely_read');
    expectIncludes('well_liked earned', badgeIds, 'well_liked');
    expectIncludes('top_scholar earned', badgeIds, 'top_scholar');
  }
  {
    const justLikes = await makeScholar('likesonly');
    // 6 articles but only 300 total likes
    for (let i = 0; i < 6; i++) {
      await makeArticle(justLikes, catId, { likeCount: 50, viewCount: 100 });
    }
    const p = await getScholarById(justLikes, null);
    const badgeIds = p.badges.map((b) => b.id);
    if (badgeIds.includes('top_scholar')) fail('top_scholar requires 500 likes', 'was earned');
    else pass('top_scholar requires 500 likes');
  }

  // ─── 12. followScholar ─────────────────────────────────────
  console.log('\n── 12. followScholar ──');
  {
    const follower = await makeUser('followerA');
    const result = await followScholar(follower, scholarA);
    expectEq('followerCount 1 after follow', result.followerCount, 1);

    const p = await getScholarById(scholarA, follower);
    expectEq('isFollowing true for follower', p.isFollowing, true);
  }
  {
    const follower = await makeUser('followerB');
    await followScholar(follower, scholarA);
    await expectErr('duplicate follow → ALREADY_FOLLOWING',
      () => followScholar(follower, scholarA), 'ALREADY_FOLLOWING');
  }
  {
    const self = await makeScholar('selffollow');
    await expectErr('self follow → CANNOT_FOLLOW_SELF',
      () => followScholar(self, self), 'CANNOT_FOLLOW_SELF');
  }
  {
    const follower = await makeUser('followerC');
    await expectErr('follow normal user → SCHOLAR_NOT_FOUND',
      () => followScholar(follower, normalUser), 'SCHOLAR_NOT_FOUND');
    await expectErr('follow pending scholar → SCHOLAR_NOT_FOUND',
      () => followScholar(follower, pendingScholar), 'SCHOLAR_NOT_FOUND');
  }

  // ─── 13. unfollowScholar ───────────────────────────────────
  console.log('\n── 13. unfollowScholar ──');
  {
    const follower = await makeUser('unfollower');
    await followScholar(follower, scholarA);
    const before = await getScholarById(scholarA, null);
    const result = await unfollowScholar(follower, scholarA);
    expectEq('followerCount decreased', result.followerCount, before.followerCount - 1);

    const after = await getScholarById(scholarA, follower);
    expectEq('isFollowing false after unfollow', after.isFollowing, false);
  }
  {
    const follower = await makeUser('unfollower-notfollowing');
    await expectErr('unfollow when not following → NOT_FOLLOWING',
      () => unfollowScholar(follower, scholarA), 'NOT_FOLLOWING');
  }

  // ─── 14. Follow isolation ──────────────────────────────────
  console.log('\n── 14. Follow isolation ──');
  {
    const f1 = await makeUser('isolation-f1');
    const f2 = await makeUser('isolation-f2');
    await followScholar(f1, scholarA);
    const p2 = await getScholarById(scholarA, f2);
    expectEq('f2 does not see f1\'s follow', p2.isFollowing, false);
  }

  // ─── 15. Error class ───────────────────────────────────────
  console.log('\n── 15. ScholarError ──');
  {
    const e = new ScholarError('SCHOLAR_NOT_FOUND', 'msg');
    expectEq('has code', e.code, 'SCHOLAR_NOT_FOUND');
    expectEq('name', e.name, 'ScholarError');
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
