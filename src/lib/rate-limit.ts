import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// In-memory sliding window fallback for environments without Upstash credentials
interface MemoryRecord {
  count: number;
  resetTime: number;
}

const memoryStore = new Map<string, MemoryRecord>();

function memoryRateLimit(
  key: string,
  limit: number = 30,
  windowMs: number = 60 * 1000
): { success: boolean; limit: number; remaining: number; reset: number } {
  const now = Date.now();
  const record = memoryStore.get(key);

  if (!record || now > record.resetTime) {
    memoryStore.set(key, { count: 1, resetTime: now + windowMs });
    return { success: true, limit, remaining: limit - 1, reset: now + windowMs };
  }

  if (record.count >= limit) {
    return { success: false, limit, remaining: 0, reset: record.resetTime };
  }

  record.count += 1;
  return { success: true, limit, remaining: limit - record.count, reset: record.resetTime };
}

export function resetMemoryRateLimit(key: string): void {
  memoryStore.delete(key);
}

let upstashRedis: Redis | null = null;

if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
  try {
    upstashRedis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
    });
  } catch (err) {
    console.warn('Failed to initialize Upstash Redis rate limiter, using memory fallback:', err);
  }
}

// One limiter per distinct (limit, window), so each caller's arguments are
// honoured in production too (a single shared limiter used to force 30/min).
const upstashLimiters = new Map<string, Ratelimit>();

function getUpstashLimiter(limit: number, windowSeconds: number): Ratelimit | null {
  if (!upstashRedis) return null;
  const cacheKey = `${limit}:${windowSeconds}`;
  let limiter = upstashLimiters.get(cacheKey);
  if (!limiter) {
    limiter = new Ratelimit({
      redis: upstashRedis,
      limiter: Ratelimit.slidingWindow(limit, `${windowSeconds} s`),
      analytics: true,
      prefix: 'rl:vocab',
    });
    upstashLimiters.set(cacheKey, limiter);
  }
  return limiter;
}

/**
 * Allows `limit` requests per `key` within a sliding window of
 * `windowSeconds` (default: 30 requests per 60 seconds).
 */
export async function rateLimit(
  key: string,
  limit: number = 30,
  windowSeconds: number = 60
): Promise<{
  success: boolean;
  limit: number;
  remaining: number;
  reset: number;
}> {
  const upstashLimiter = getUpstashLimiter(limit, windowSeconds);
  if (upstashLimiter) {
    try {
      const result = await upstashLimiter.limit(key);
      return {
        success: result.success,
        limit: result.limit,
        remaining: result.remaining,
        reset: result.reset,
      };
    } catch (err) {
      console.warn('Upstash rate limit request failed, falling back to memory:', err);
      return memoryRateLimit(key, limit, windowSeconds * 1000);
    }
  }

  return memoryRateLimit(key, limit, windowSeconds * 1000);
}
