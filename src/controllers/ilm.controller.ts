import type { Request, Response } from 'express';
import {
  getCategoriesService,
  getArticlesService,
  getArticleBySlugService,
} from '../services/ilm.service.js';

export const getCategories = async (_req: Request, res: Response) => {
  try {
    const categories = await getCategoriesService();
    return res.json({ data: categories });
  } catch (error) {
    console.error('getCategories Error:', error);
    return res.status(500).json({ error: 'Failed to fetch categories' });
  }
};

export const getArticles = async (req: Request, res: Response) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(
      50,
      Math.max(1, parseInt(String(req.query.limit ?? '10'), 10) || 10)
    );
    const categorySlug = req.query.category
      ? String(req.query.category)
      : undefined;

    const result = await getArticlesService({ page, limit, categorySlug });
    return res.json(result);
  } catch (error) {
    console.error('getArticles Error:', error);
    return res.status(500).json({ error: 'Failed to fetch articles' });
  }
};

export const getArticleBySlug = async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;

    if (!slug) {
      return res.status(400).json({ error: 'Slug is required' });
    }

    const article = await getArticleBySlugService(String(slug));
    return res.json({ data: article });
  } catch (error) {
    if (error instanceof Error && error.message === 'ARTICLE_NOT_FOUND') {
      return res.status(404).json({ error: 'Article not found' });
    }
    console.error('getArticleBySlug Error:', error);
    return res.status(500).json({ error: 'Failed to fetch article' });
  }
};
