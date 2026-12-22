import { afterEach, describe, expect, it, vi } from "vitest";

describe("in-memory rate limit store", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  it("drops expired keys once the sweep interval has passed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T00:00:00Z"));
    const { rateLimit, memoryStoreSize } = await import("../rate-limit");

    for (let i = 0; i < 50; i++) await rateLimit(`ip:${i}`, 5, 10);
    expect(memoryStoreSize()).toBe(50);

    // Windows of 10 s are long over; the next new key triggers a sweep.
    vi.setSystemTime(new Date("2026-12-22T00:02:00Z"));
    await rateLimit("ip:new", 5, 10);
    expect(memoryStoreSize()).toBe(1);
  });

  it("never holds more than the cap, dropping the oldest keys first", async () => {
    const { rateLimit, memoryStoreSize, MEMORY_STORE_MAX_KEYS } = await import("../rate-limit");

    for (let i = 0; i < MEMORY_STORE_MAX_KEYS + 25; i++) await rateLimit(`flood:${i}`, 5, 3600);
    expect(memoryStoreSize()).toBeLessThanOrEqual(MEMORY_STORE_MAX_KEYS);

    // The newest key is still counted: a second call reports one fewer remaining.
    const last = `flood:${MEMORY_STORE_MAX_KEYS + 24}`;
    expect((await rateLimit(last, 5, 3600)).remaining).toBe(3);
    // The oldest key was evicted, so it starts over.
    expect((await rateLimit("flood:0", 5, 3600)).remaining).toBe(4);
  });

  it("still blocks a key that goes over its limit", async () => {
    const { rateLimit } = await import("../rate-limit");
    for (let i = 0; i < 3; i++) expect((await rateLimit("login:ip:1", 3, 60)).success).toBe(true);
    expect((await rateLimit("login:ip:1", 3, 60)).success).toBe(false);
  });
});
