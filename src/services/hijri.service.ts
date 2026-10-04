import axios, { AxiosError } from 'axios';
import NodeCache from 'node-cache';
import axiosRetry from 'axios-retry';
import https from 'https';
import redisClient from '../config/redis.js';
import eventsData from '../data/events.json' with { type: 'json' };

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

interface AlAdhanDay {
  hijri: {
    day: string;
    month: { en: string; number: number };
    year: string;
  };
  gregorian: {
    day: string;
    date: string;
    weekday: { en: string };
  };
}

interface EventEntry {
  day: number;
  title: string;
  type: string;
}

export interface HijriDay {
  h: number;
  m: string;
  hy: string;
  g: number;
  weekday: string;
  date: string;
  events: EventEntry[];
}

// ─────────────────────────────────────────────
// Setup
// ─────────────────────────────────────────────

const myCache = new NodeCache({ stdTTL: 86400 });

const httpsAgent = new https.Agent({
  keepAlive: true,
  family: 4,
});

axiosRetry(axios, {
  retries: 3,
  retryDelay: (retryCount) => retryCount * 1000,
  retryCondition: (error) =>
    axiosRetry.isNetworkError(error) || axiosRetry.isRetryableError(error),
});

// ─────────────────────────────────────────────
// Service
// ─────────────────────────────────────────────

export const getCalendarService = async (input: {
  month: string;
  year: string;
  lat: string;
  lng: string;
}): Promise<HijriDay[]> => {
  const { month, year, lat, lng } = input;

  // Cache key includes rounded lat/lng. Umm al-Qura is a calculated
  // calendar (same dates worldwide), but including coordinates is
  // defensive: if the method ever changes, the cache can't silently
  // serve one location's data to another. 2 decimal places ≈ 1km,
  // plenty of sharing between users in the same city.
  const latKey = lat.slice(0, 5);
  const lngKey = lng.slice(0, 5);
  const cacheKey = `hamdoo:cal:${month}:${year}:${latKey}:${lngKey}`;

  // 1. Redis
  try {
    const cachedData = await redisClient.get(cacheKey);
    if (cachedData) {
      return JSON.parse(cachedData) as HijriDay[];
    }
  } catch (redisErr) {
    console.warn('[hijri] Redis GET failed, falling through to API:', redisErr);
  }

  // 2. AlAdhan
  try {
    const response = await axios.get(
      `https://api.aladhan.com/v1/gToHCalendar/${month}/${year}`,
      {
        params: { latitude: lat, longitude: lng, method: 4 },
        timeout: 15000,
        httpsAgent,
      }
    );

    const rawDays = response.data?.data;
    if (!Array.isArray(rawDays)) {
      throw new Error('UPSTREAM_INVALID_SHAPE');
    }

    const events = eventsData as Record<string, EventEntry[] | undefined>;

    const enrichedData: HijriDay[] = rawDays.map((day: AlAdhanDay) => {
      const [dd, mm, yyyy] = day.gregorian.date.split('-');
      const monthKey = String(day.hijri.month.number);
      const hijriDayNum = parseInt(day.hijri.day, 10);
      const dayEvents =
        events[monthKey]?.filter((e) => Number(e.day) === hijriDayNum) ?? [];

      return {
        h: hijriDayNum,
        m: day.hijri.month.en,
        hy: day.hijri.year,
        g: parseInt(day.gregorian.day, 10),
        weekday: day.gregorian.weekday.en,
        date: `${yyyy}-${mm}-${dd}`,
        events: dayEvents,
      };
    });

    // 3. Dynamic TTL
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    const tMonth = parseInt(month, 10);
    const tYear = parseInt(year, 10);

    let ttlSeconds = 86400;
    if (tYear < currentYear || (tYear === currentYear && tMonth < currentMonth)) {
      ttlSeconds = 60 * 60 * 24 * 30;
    } else if (tYear > currentYear || (tYear === currentYear && tMonth > currentMonth)) {
      ttlSeconds = 60 * 60 * 24 * 7;
    }

    // 4. Write to Redis + in-memory stale cache
    try {
      await redisClient.setEx(cacheKey, ttlSeconds, JSON.stringify(enrichedData));
      myCache.set(cacheKey, enrichedData);
    } catch (redisErr) {
      console.error('[hijri] Redis SET failed:', redisErr);
    }

    return enrichedData;
  } catch (error) {
    const axiosError = error as AxiosError;
    console.error(
      `[hijri] AlAdhan error: ${axiosError.response?.status ?? 'N/A'} — ${axiosError.message}`
    );

    // 5. Stale-while-revalidate fallback
    const stale = myCache.get<HijriDay[]>(cacheKey);
    if (stale) {
      console.warn('[hijri] Serving stale in-memory cache');
      return stale;
    }

    throw new Error('UPSTREAM_UNAVAILABLE');
  }
};
