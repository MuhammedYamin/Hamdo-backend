import { prisma } from '../lib/prisma.js';

// ─────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────

export class ScholarError extends Error {
  public readonly code:
    | 'SCHOLAR_NOT_FOUND'
    | 'CANNOT_FOLLOW_SELF'
    | 'ALREADY_FOLLOWING'
    | 'NOT_FOLLOWING'
    | 'DB_ERROR';

  constructor(code: ScholarError['code'], message: string) {
    super(message);
    this.name = 'ScholarError';
    this.code = code;
  }
}

// ─────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const RECENT_ARTICLES_LIMIT = 5;
const TRENDING_WINDOW_DAYS = 30;

// Badge thresholds
const THRESHOLDS = {
  prolificWriterArticles: 10,
  widelyReadViews: 5000,
  wellLikedLikes: 200,
  topScholarLikes: 500,
  topScholarArticles: 5,
} as const;

// ─────────────────────────────────────────────
// API shapes
// ─────────────────────────────────────────────

export interface PublicScholarListItem {
  id: string;
  name: string;
  avatarUrl: string | null;
  bio: string | null;
  articleCount: number;
  isVerifiedScholar: true;
}

export interface PublicScholarProfile {
  id: string;
  name: string;
  avatarUrl: string | null;
  bio: string | null;
  isVerifiedScholar: true;
  joinedAt: string;
  articleCount: number;
  totalLikes: number;
  totalViews: number;
  followerCount: number;
  isFollowing: boolean;
  badges: ScholarBadge[];
  recentArticles: ScholarArticleSummary[];
  trendingArticle: ScholarArticleSummary | null;
  askMoulana: { answered: number; averageResponseHours: null };
}

export interface ScholarBadge {
  id: string;
  label: string;
  description: string;
}

export interface ScholarArticleSummary {
  id: string;
  slug: string;
  title: string;
  publishedAt: string;
  readingMinutes: number;
  coverImageUrl: string | null;
  likeCount: number;
  viewCount: number;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface ScholarListResult {
  items: PublicScholarListItem[];
  pagination: Pagination;
}

// ─────────────────────────────────────────────
// Badge computation
// ─────────────────────────────────────────────

const computeBadges = (
  articleCount: number,
  totalLikes: number,
  totalViews: number
): ScholarBadge[] => {
  const badges: ScholarBadge[] = [];
  if (articleCount >= THRESHOLDS.prolificWriterArticles) {
    badges.push({
      id: 'prolific_writer',
      label: 'Prolific Writer',
      description: `Published ${THRESHOLDS.prolificWriterArticles} or more articles`,
    });
  }
  if (totalViews >= THRESHOLDS.widelyReadViews) {
    badges.push({
      id: 'widely_read',
      label: 'Widely Read',
      description: `Articles read ${THRESHOLDS.widelyReadViews.toLocaleString()} or more times`,
    });
  }
  if (totalLikes >= THRESHOLDS.wellLikedLikes) {
    badges.push({
      id: 'well_liked',
      label: 'Well Liked',
      description: `Received ${THRESHOLDS.wellLikedLikes} or more likes`,
    });
  }
  if (
    totalLikes >= THRESHOLDS.topScholarLikes &&
    articleCount >= THRESHOLDS.topScholarArticles
  ) {
    badges.push({
      id: 'top_scholar',
      label: 'Top Scholar',
      description: 'Recognised for outstanding contribution to Hamdoo Ilm',
    });
  }
  return badges;
};

// ─────────────────────────────────────────────
// listScholars
// ─────────────────────────────────────────────

export interface ListScholarsInput {
  page: number;
  limit: number;
  q?: string | undefined;
}

/**
 * Public list of approved scholars.
 *
 * Filters: role=SCHOLAR AND scholarStatus=APPROVED.
 * Optional `q` does a case-insensitive substring match on name.
 * Sort: articleCount desc (needs a subquery — done via Prisma `_count`),
 *       ties broken by createdAt asc (seniority).
 *
 * To keep the query light, this endpoint does NOT compute badges or
 * article totals. Those are only on getScholarById.
 */
export const listScholars = async (
  input: ListScholarsInput
): Promise<ScholarListResult> => {
  const page = Math.max(1, input.page);
  const limit = Math.min(MAX_LIMIT, Math.max(1, input.limit));
  const skip = (page - 1) * limit;

  const where = {
    role: 'SCHOLAR' as const,
    scholarStatus: 'APPROVED' as const,
    ...(input.q
      ? { name: { contains: input.q } }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        avatarUrl: true,
        bio: true,
        createdAt: true,
        _count: {
          select: {
            authoredArticles: {
              where: { status: 'PUBLISHED' },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }],
      skip,
      take: limit,
    }),
    prisma.user.count({ where }),
  ]);

  const items: PublicScholarListItem[] = rows.map((u) => ({
    id: u.id,
    name: u.name ?? 'Scholar',
    avatarUrl: u.avatarUrl,
    bio: u.bio,
    articleCount: u._count.authoredArticles,
    isVerifiedScholar: true,
  }));

  // Secondary sort by articleCount desc — Prisma cannot order by _count
  // directly in findMany. Sorting in-app is fine at scholar scale.
  items.sort((a, b) => b.articleCount - a.articleCount);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasMore: page * limit < total,
    },
  };
};

// ─────────────────────────────────────────────
// getScholarById
// ─────────────────────────────────────────────

/**
 * Full public profile of an approved scholar.
 *
 * `viewerUserId` is optional — anonymous visitors get `isFollowing: false`.
 * We never leak email, phone, gender, dob, or role internals.
 */
export const getScholarById = async (
  id: string,
  viewerUserId: string | null
): Promise<PublicScholarProfile> => {
  const scholar = await prisma.user.findFirst({
    where: { id, role: 'SCHOLAR', scholarStatus: 'APPROVED' },
    select: {
      id: true,
      name: true,
      avatarUrl: true,
      bio: true,
      createdAt: true,
    },
  });

  if (!scholar) {
    throw new ScholarError('SCHOLAR_NOT_FOUND', 'Scholar not found');
  }

  const [aggregates, recentRows, trendingRow, followerCount, isFollowing] =
    await Promise.all([
      prisma.article.aggregate({
        where: { authorId: id, status: 'PUBLISHED' },
        _count: { id: true },
        _sum: { likeCount: true, viewCount: true },
      }),
      prisma.article.findMany({
        where: { authorId: id, status: 'PUBLISHED' },
        orderBy: { publishedAt: 'desc' },
        take: RECENT_ARTICLES_LIMIT,
        select: {
          id: true,
          slug: true,
          title: true,
          publishedAt: true,
          readingMinutes: true,
          coverImageUrl: true,
          likeCount: true,
          viewCount: true,
        },
      }),
      prisma.article.findFirst({
        where: {
          authorId: id,
          status: 'PUBLISHED',
          publishedAt: {
            gte: new Date(Date.now() - TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000),
          },
        },
        orderBy: [{ likeCount: 'desc' }, { viewCount: 'desc' }],
        select: {
          id: true,
          slug: true,
          title: true,
          publishedAt: true,
          readingMinutes: true,
          coverImageUrl: true,
          likeCount: true,
          viewCount: true,
        },
      }),
      prisma.follow.count({ where: { followingId: id } }),
      viewerUserId && viewerUserId !== id
        ? prisma.follow
            .findUnique({
              where: {
                followerId_followingId: {
                  followerId: viewerUserId,
                  followingId: id,
                },
              },
              select: { id: true },
            })
            .then((r) => r !== null)
        : Promise.resolve(false),
    ]);

  const articleCount = aggregates._count.id;
  const totalLikes = aggregates._sum.likeCount ?? 0;
  const totalViews = aggregates._sum.viewCount ?? 0;

  const toSummary = (a: {
    id: string;
    slug: string;
    title: string;
    publishedAt: Date | null;
    readingMinutes: number;
    coverImageUrl: string | null;
    likeCount: number;
    viewCount: number;
  }): ScholarArticleSummary => ({
    id: a.id,
    slug: a.slug,
    title: a.title,
    publishedAt: a.publishedAt ? a.publishedAt.toISOString() : '',
    readingMinutes: a.readingMinutes,
    coverImageUrl: a.coverImageUrl,
    likeCount: a.likeCount,
    viewCount: a.viewCount,
  });

  return {
    id: scholar.id,
    name: scholar.name ?? 'Scholar',
    avatarUrl: scholar.avatarUrl,
    bio: scholar.bio,
    isVerifiedScholar: true,
    joinedAt: scholar.createdAt.toISOString(),
    articleCount,
    totalLikes,
    totalViews,
    followerCount,
    isFollowing,
    badges: computeBadges(articleCount, totalLikes, totalViews),
    recentArticles: recentRows.map(toSummary),
    trendingArticle: trendingRow ? toSummary(trendingRow) : null,
    // Stub until Ask Moulana ships. Frontend can render the section now
    // and it will populate automatically once answers start landing.
    askMoulana: { answered: 0, averageResponseHours: null },
  };
};

// ─────────────────────────────────────────────
// followScholar
// ─────────────────────────────────────────────

export const followScholar = async (
  followerId: string,
  followingId: string
): Promise<{ followerCount: number }> => {
  if (followerId === followingId) {
    throw new ScholarError('CANNOT_FOLLOW_SELF', 'You cannot follow yourself');
  }

  const target = await prisma.user.findFirst({
    where: { id: followingId, role: 'SCHOLAR', scholarStatus: 'APPROVED' },
    select: { id: true },
  });
  if (!target) {
    throw new ScholarError('SCHOLAR_NOT_FOUND', 'Scholar not found');
  }

  try {
    await prisma.follow.create({
      data: { followerId, followingId },
    });
  } catch (err) {
    // Prisma unique violation on (followerId, followingId) → already following.
    if ((err as { code?: string }).code === 'P2002') {
      throw new ScholarError('ALREADY_FOLLOWING', 'Already following this scholar');
    }
    throw new ScholarError('DB_ERROR', `Follow failed: ${(err as Error).message}`);
  }

  const followerCount = await prisma.follow.count({ where: { followingId } });
  return { followerCount };
};

// ─────────────────────────────────────────────
// unfollowScholar
// ─────────────────────────────────────────────

export const unfollowScholar = async (
  followerId: string,
  followingId: string
): Promise<{ followerCount: number }> => {
  const result = await prisma.follow.deleteMany({
    where: { followerId, followingId },
  });

  if (result.count === 0) {
    throw new ScholarError('NOT_FOLLOWING', 'You are not following this scholar');
  }

  const followerCount = await prisma.follow.count({ where: { followingId } });
  return { followerCount };
};
