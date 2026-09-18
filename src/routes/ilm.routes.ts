import { Router } from 'express';
import {
  getCategories,
  getArticles,
  getArticleBySlug,
} from '../controllers/ilm.controller.js';

const router = Router();

/**
 * @route   GET /api/ilm/categories
 * @desc    Get all Ilm categories
 * @access  Public
 */
router.get('/categories', getCategories);

/**
 * @route   GET /api/ilm/articles
 * @desc    Get paginated list of published articles
 * @access  Public
 * @params  page, limit, category
 */
router.get('/articles', getArticles);

/**
 * @route   GET /api/ilm/articles/:slug
 * @desc    Get single article by slug with full content
 * @access  Public
 */
router.get('/articles/:slug', getArticleBySlug);

export default router;
