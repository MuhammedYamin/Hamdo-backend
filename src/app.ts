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

dotenv.config();

const app: Application = express();

// Middleware
app.use(helmet());
app.use(cors({
  origin: [
    'http://localhost:3000',       // dev
    'http://localhost:8081',       // RN Metro
    'https://hamdooapp.com',       // prod website
    'https://admin.hamdooapp.com', // prod admin
  ],
  credentials: true,
}));
app.use(morgan('dev'));
app.use(express.json({ limit: '1mb' }));

const limiter = rateLimit({
  windowMs: 60 * 1000,        // 1 minute
  max: 60,                    // 60 requests per minute per IP
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisStore({
    sendCommand: (...args: string[]) =>
      redisClient.sendCommand(args as string[]) as Promise<any>,
  }),
  message: { error: 'Too many requests, please try again later.' },
});

app.use('/api', limiter);


// Routes
app.use('/api/calendar', hijriRoutes);
app.use('/api/ilm', ilmRoutes);

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', message: 'Hamdoo API is running' });
});

// Global error handler
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;
