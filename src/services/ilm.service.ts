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

// ARTICLES — LIST (paginated, category filter)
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

  const [articles, total] = await Promise.all([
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
            slug: true,
            avatarUrl: true,
            isVerified: true,
          },
        },
      },
      orderBy: [{ isFeatured: 'desc' }, { publishedAt: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.article.count({ where }),
  ]);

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

// ARTICLE — SINGLE (by slug, with full content)
export const getArticleBySlugService = async (slug: string) => {
  const article = await prisma.article.findFirst({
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
          slug: true,
          bio: true,
          avatarUrl: true,
          isVerified: true,
        },
      },
    },
  });

  if (!article) {
    throw new Error('ARTICLE_NOT_FOUND');
  }

  // Fire-and-forget view count increment
  void prisma.article
    .update({
      where: { id: article.id },
      data: { viewCount: { increment: 1 } },
    })
    .catch((err) => console.error('View count increment failed:', err));

  return article;
};
