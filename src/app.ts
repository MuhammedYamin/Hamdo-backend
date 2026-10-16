import express, { type Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import dotenv from 'dotenv';
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import redisClient from './config/redis.js';

import hijriRoutes from './routes/hijri.routes.js';
import ilmRoutes from './routes/ilm.routes.js';
import authRoutes from './routes/auth.routes.js';
import { errorHandler } from './middleware/errorHandler.js';
import scholarRoutes from './routes/scholar.routes.js';
import khatamRoutes from './routes/khatam.routes.js';
import qaRoutes from './routes/qa.routes.js';

dotenv.config();

const app: Application = express();

app.set('etag', false);

// Middleware
app.use(helmet());
app.use(cors({
  origin: [
    'http://localhost:3000',
    'http://localhost:8081',
    'https://hamdooapp.com',
    'https://admin.hamdooapp.com',
  ],
  credentials: true,
}));
app.use(morgan('dev'));
app.use(express.json({ limit: '1mb' }));

// Global rate limiter — 60/min per IP on all /api/*
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisStore({
    sendCommand: (...args: string[]) =>
      redisClient.sendCommand(args as string[]) as Promise<any>,
  }),
  message: { error: 'Too many requests, please try again later.' },
});

// Explicit no-store on /api/* so clients never heuristic-cache either.
// Belt-and-braces alongside the disabled ETag.
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.use('/api', limiter);

// Routes
app.use('/api/calendar', hijriRoutes);
app.use('/api/ilm', ilmRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/scholars', scholarRoutes);
app.use('/api/khatam', khatamRoutes);
app.use('/api/qa', qaRoutes);

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', message: 'Hamdoo API is running' });
});

// Global error handler
app.use(errorHandler);

export default app;
