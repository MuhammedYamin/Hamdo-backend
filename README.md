# Hamdoo Backend

Hamdoo Backend is a TypeScript + Express API for serving Hijri calendar data. It fetches month-level Hijri dates from the AlAdhan API, enriches each day with local Islamic event metadata, and caches results in Redis with an in-memory fallback.

## Features

- Express 5 API written in TypeScript
- Hijri calendar endpoint with Gregorian date mapping
- Local event enrichment from [`src/data/events.json`](/home/yamin/Jectspro/Hamdoo-backend/src/data/events.json)
- Redis caching for repeated month/year requests
- In-memory stale cache fallback when the upstream API is unavailable
- Basic security and logging via `helmet`, `cors`, and `morgan`

## Tech Stack

- Node.js
- TypeScript
- Express
- Redis
- Axios
- NodeCache

## Project Structure

```text
src/
  app.ts                   Express app setup
  server.ts                Server entrypoint
  config/redis.ts          Redis client configuration
  controllers/             Request handlers
  routes/                  API routes
  services/                External API and caching logic
  data/events.json         Local Hijri event metadata
```

## Requirements

- Node.js 18+
- npm
- Redis server running locally or remotely

## Installation

```bash
npm install
```

## Environment Variables

Create a `.env` file in the project root:

```env
PORT=5000
REDIS_URL=redis://localhost:6379
```

Notes:

- `REDIS_URL` is optional. If omitted, the app uses `redis://localhost:6379`.
- The current server code listens on port `5000` directly in [`src/server.ts`](/home/yamin/Jectspro/Hamdoo-backend/src/server.ts), even though `PORT` is read for logging.

## Running the Project

Development:

```bash
npm run dev
```

Build:

```bash
npm run build
```

Start:

```bash
npm start
```

Health check:

```bash
curl http://localhost:5000/health
```

## API

### `GET /health`

Returns the API health status.

Example response:

```json
{
  "status": "OK",
  "message": "Hamdoo API is running"
}
```

### `GET /api/calendar/hijri`

Fetches a month-long Hijri calendar using the Umm al-Qura calculation method and enriches each day with local event data.

Query parameters:

- `month` - Gregorian month number, for example `4`
- `year` - Gregorian year, for example `2026`
- `lat` - Latitude used by the upstream calendar API
- `lng` - Longitude used by the upstream calendar API

Example request:

```bash
curl "http://localhost:5000/api/calendar/hijri?month=4&year=2026&lat=24.7136&lng=46.6753"
```

Example response:

```json
[
  {
    "h": 13,
    "m": "Shawwal",
    "hy": "1447",
    "g": 1,
    "weekday": "Wednesday",
    "date": "2026-04-01",
    "events": []
  }
]
```

Response fields:

- `h` - Hijri day number
- `m` - Hijri month name
- `hy` - Hijri year
- `g` - Gregorian day number
- `weekday` - Gregorian weekday in English
- `date` - Gregorian date in `YYYY-MM-DD`
- `events` - Matching local events for that Hijri day

## Caching Behavior

- Redis keys are stored as `hamdoo:cal:<month>:<year>`
- Current month data is cached for 24 hours
- Past month data is cached for 30 days
- Future month data is cached for 7 days
- If Redis is unavailable, the service still attempts the upstream API
- If the upstream API fails and a stale in-memory cache exists, stale data is returned

## Data Source

- Upstream Hijri calendar data: AlAdhan Calendar API
- Local event metadata: [`src/data/events.json`](/home/yamin/Jectspro/Hamdoo-backend/src/data/events.json)

## Scripts

- `npm run dev` - Start the development server with `nodemon` and `tsx`
- `npm run build` - Compile TypeScript
- `npm start` - Run the compiled server entrypoint

## Notes

- The main public route is registered under [`src/app.ts`](/home/yamin/Jectspro/Hamdoo-backend/src/app.ts) at `/api/calendar`.
- The current implementation only exposes one business endpoint: [`src/routes/hijri.routes.ts`](/home/yamin/Jectspro/Hamdoo-backend/src/routes/hijri.routes.ts).
- Event enrichment is based on Hijri month/day matching, not Gregorian dates.

## License

ISC
