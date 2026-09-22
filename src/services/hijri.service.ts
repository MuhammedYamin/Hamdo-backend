import axios, { AxiosError } from 'axios';
import NodeCache from 'node-cache';
import axiosRetry from 'axios-retry';
import https from 'https';
import redisClient from '../config/redis.js';
import eventsData from '../data/events.json' with { type: 'json' };

// Standardize standard types inline or in types file
interface HijriDay {
  hijri: {
    day: string;
    month: { en: string; number: number };
    year: string;
  };
  gregorian: {
    day: string;
    date: string; // "26-03-2026"
    weekday: { en: string };
  };
}

interface EventEntry {
  day: number;
  title: string;
  type: string;
}

type HijriMonth =
  | "Muharram" | "Safar" | "Rabi' al-awwal" | "Rabi' al-thani"
  | "Jumada al-ula" | "Jumada al-akhira" | "Rajab" | "Sha'ban"
  | "Ramadan" | "Shawwal" | "Dhu al-Qi'dah" | "Dhu al-Hijjah";

const myCache = new NodeCache({ stdTTL: 86400 }); // 24 Hours Cache

const httpsAgent = new https.Agent({
  keepAlive: true,
  family: 4 // Force IPv4
});

axiosRetry(axios, {
  retries: 3,
  retryDelay: (retryCount) => retryCount * 1000,
  retryCondition: (error) => axiosRetry.isNetworkError(error) || axiosRetry.isRetryableError(error)
});

export const getCalendarService = async ({
  month,
  year,
  lat,
  lng
}: {
  month: string;
  year: string;
  lat: string;
  lng: string;
}) => {
  // Cache by Month/Year so thousands of users hit the SAME cache!
  const cacheKey = `hamdoo:cal:${month}:${year}`;

  // 1. Try to get from Redis
  try {
    const cachedData = await redisClient.get(cacheKey);
    if (cachedData) {
      console.log("[Redis HIT]:", cacheKey);
      return JSON.parse(cachedData);
    }
  }
  catch (redisErr) {
    console.warn("⚠️ Redis unavailable, falling back to API:", redisErr);
  }

  // fetching from aladhan api

  try {
    console.log("Fetching from AlAdhan API...");
    const response = await axios.get(
      `https://api.aladhan.com/v1/gToHCalendar/${month}/${year}`,
      {
        params: {
          latitude: lat,
          longitude: lng,
          method: 4 // Umm al-Qura
        },
        timeout: 15000,
        httpsAgent
      }
    );

    // FIX 2: Ensure mapping returns exactly what the frontend expects
    const enrichedData = response.data.data.map((day: HijriDay) => {
      const [dd, mm, yyyy] = day.gregorian.date.split('-');
      const isoDate = `${yyyy}-${mm}-${dd}`;
      const typedEventsData = eventsData as Record<string, EventEntry[] | undefined>;

      const monthKey = String(day.hijri.month.number);
      const hijriDayNum = parseInt(day.hijri.day);
      console.log(`Searching for month: "${monthKey}"`); // Check for spaces or weird quotes

      // Look up events for this specific Hijri Day
      // We use .filter to allow multiple events on the same day
      const dayEvents = typedEventsData[monthKey]?.filter((e: EventEntry) => Number(e.day) === hijriDayNum) || [];

      return {
        h: hijriDayNum,
        m: day.hijri.month.en,
        hy: day.hijri.year,
        g: parseInt(day.gregorian.day),
        weekday: day.gregorian.weekday.en,
        date: isoDate,
        events: dayEvents // This is now part of the object stored in Redis!
      };
    });

    // --- 2. DYNAMIC TTL LOGIC ---
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    const tMonth = parseInt(month);
    const tYear = parseInt(year);

    let ttlSeconds = 86400; // Default: 24h

    if (tYear < currentYear || (tYear === currentYear && tMonth < currentMonth)) {
      // PAST: Set it and forget it (30 Days)
      ttlSeconds = 60 * 60 * 24 * 30;
    } else if (tYear > currentYear || (tYear === currentYear && tMonth > currentMonth)) {
      // FUTURE: Check once a week (7 Days)
      ttlSeconds = 60 * 60 * 24 * 7;
    }

    // 3. Store in Redis
    try {
      await redisClient.setEx(cacheKey, ttlSeconds, JSON.stringify(enrichedData));
      myCache.set(cacheKey, enrichedData);
    } catch (redisErr) {
      console.error("Redis SET failed:", redisErr);
    }
    return enrichedData;

  } catch (error) {
    if (axios.isAxiosError(error)) {
      const axiosError = error as AxiosError;
      console.error(`[Hijri Service] API Error: ${axiosError.response?.status} - ${axiosError.message}`);

      // Stale-While-Revalidate pattern (Serves dead cache if API goes down!)
      if (myCache.has(cacheKey)) {
        console.log("API down. Serving stale cache fallback.");
        return myCache.get(cacheKey);
      }

      throw new Error("External Calendar API is currently unreachable");
    }

    console.error("[Hijri Service] Internal Error:", error);
    throw new Error("Failed to process calendar data");
  }

};
