import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// In-memory sliding window fallback for environments without Upstash credentials
interface MemoryRecord {
  count: number;
  resetTime: number;
}

const memoryStore = new Map<string, MemoryRecord>();

/** Most keys kept in memory; past it the oldest are dropped first. */
export const MEMORY_STORE_MAX_KEYS = 10_000;
/** Expired keys are swept at most this often. */
const SWEEP_INTERVAL_MS = 60 * 1000;
let lastSweep = 0;

/**
 * Keeps the fallback store bounded. Without it every distinct key (one per IP,
 * email or user) stayed in memory for the life of the instance, so requests
 * from many addresses could grow it without limit.
 */
function pruneMemoryStore(now: number): void {
  if (now - lastSweep >= SWEEP_INTERVAL_MS) {
    lastSweep = now;
    for (const [key, record] of memoryStore) {
      if (now > record.resetTime) memoryStore.delete(key);
    }
  }
  // A Map iterates in insertion order, so the first keys are the oldest.
  while (memoryStore.size >= MEMORY_STORE_MAX_KEYS) {
    const oldest = memoryStore.keys().next().value;
    if (oldest === undefined) break;
    memoryStore.delete(oldest);
  }
}

/** Number of keys held by the in-memory fallback (for tests). */
export function memoryStoreSize(): number {
  return memoryStore.size;
}

function memoryRateLimit(
  key: string,
  limit: number = 30,
  windowMs: number = 60 * 1000
): { success: boolean; limit: number; remaining: number; reset: number } {
  const now = Date.now();
  const record = memoryStore.get(key);

  if (!record) pruneMemoryStore(now);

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
