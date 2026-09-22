# Hamdoo Backend

API for the Hamdoo Islamic super-app. Node.js + Express 5 + TypeScript + Prisma + MariaDB.

The mobile app (React Native) and website (Next.js) live in separate repositories. This repo is the backend only.

## Stack

- Node.js v26
- TypeScript (strict, ESM via `nodenext`)
- Express 5
- Prisma 7 with MariaDB adapter
- MariaDB 12
- Redis (caching, rate limiting, session cooldowns)
- Zod v4 for input validation
- Nodemailer with Brevo SMTP (SES fallback)
- Cloudflare Turnstile for bot protection

## Requirements

- Node.js v26
- MariaDB 12 running locally
- Redis running locally on port 6379
- npm

## Setup

```bash
git clone <repo-url>
cd Hamdoo-backend
npm install
cp .env.example .env
# fill in .env with real values (see below)
npx prisma migrate deploy
npx prisma generate
npm run dev
