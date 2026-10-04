import { prisma } from '../lib/prisma.js';

// CATEGORIES
export const getCategoriesService = async () => {
  const categories = await prisma.category.findMany({
    orderBy: { order: 'asc' },
    select: {
      id: true,
      name: true,
      slug: true,
      arabicName: true,
      description: true,
      icon: true,
      color: true,
      order: true,
      _count: {
        select: {
          articles: {
            where: { status: 'PUBLISHED' },
          },
        },
      },
    },
  });

  return categories;
};


// Author byline shape

interface AuthorRow {
  id: string;
  name: string | null;
  avatarUrl: string | null;
  bio?: string | null;
  role: string;
  scholarStatus: string;
}

const toAuthorByline = (
  u: AuthorRow
): {
  id: string;
  name: string | null;
  avatarUrl: string | null;
  bio?: string | null;
  isVerified: boolean;
} => {
  const isVerified = u.role === 'SCHOLAR' && u.scholarStatus === 'APPROVED';
  const base: {
    id: string;
    name: string | null;
    avatarUrl: string | null;
    bio?: string | null;
    isVerified: boolean;
  } = {
    id: u.id,
    name: u.name,
    avatarUrl: u.avatarUrl,
    isVerified,
  };
  if (u.bio !== undefined) base.bio = u.bio;
  return base;
};

// ─────────────────────────────────────────────
// ARTICLES — LIST (paginated, category filter)
// ─────────────────────────────────────────────

export const getArticlesService = async ({
  page,
  limit,
  categorySlug,
}: {
  page: number;
  limit: number;
  categorySlug?: string | undefined;
}) => {
  const where = {
    status: 'PUBLISHED' as const,
    ...(categorySlug ? { category: { slug: categorySlug } } : {}),
  };

  const [articlesRaw, total] = await Promise.all([
    prisma.article.findMany({
      where,
      select: {
        id: true,
        title: true,
        slug: true,
        subtitle: true,
        excerpt: true,
        coverImageUrl: true,
        isFeatured: true,
        readingMinutes: true,
        publishedAt: true,
        likeCount: true,
        commentCount: true,
        viewCount: true,
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
            arabicName: true,
            icon: true,
            color: true,
          },
        },
        author: {
          select: {
            id: true,
            name: true,
            avatarUrl: true,
            role: true,
            scholarStatus: true,
          },
        },
      },
      orderBy: [{ isFeatured: 'desc' }, { publishedAt: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.article.count({ where }),
  ]);

  const articles = articlesRaw.map((a) => ({
    ...a,
    author: toAuthorByline(a.author as AuthorRow),
  }));

  return {
    articles,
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
// ARTICLE — SINGLE (by slug, with full content)
// ─────────────────────────────────────────────

export const getArticleBySlugService = async (slug: string) => {
  const articleRaw = await prisma.article.findFirst({
    where: {
      slug,
      status: 'PUBLISHED',
    },
    include: {
      category: {
        select: {
          id: true,
          name: true,
          slug: true,
          arabicName: true,
          icon: true,
          color: true,
        },
      },
      author: {
        select: {
          id: true,
          name: true,
          bio: true,
          avatarUrl: true,
          role: true,
          scholarStatus: true,
        },
      },
    },
  });

  if (!articleRaw) {
    throw new Error('ARTICLE_NOT_FOUND');
  }

  // Fire-and-forget view count increment
  void prisma.article
    .update({
      where: { id: articleRaw.id },
      data: { viewCount: { increment: 1 } },
    })
    .catch((err) => console.error('View count increment failed:', err));

  return {
    ...articleRaw,
    author: toAuthorByline(articleRaw.author as AuthorRow),
  };
};
