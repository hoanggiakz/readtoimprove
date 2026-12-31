// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Prisma } from "@prisma/client";

const { mockFindMany, mockExecuteRaw, mockTransaction, mockUserUpdate } = vi.hoisted(() => ({
  mockFindMany: vi.fn(),
  mockExecuteRaw: vi.fn((query: unknown) => ({ query })),
  mockTransaction: vi.fn(async (statements: unknown[]) => statements),
  mockUserUpdate: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    article: { findMany: mockFindMany },
    user: { update: mockUserUpdate },
    $executeRaw: mockExecuteRaw,
    $transaction: mockTransaction,
  },
}));

import { recordActivity, recordLogin, touchLastActive, TOUCH_EVERY_MS } from "@/lib/activity/server";
import { activityReportSchema } from "@/lib/activity/report";

const NOW = new Date("2026-12-31T10:00:00Z");
const report = (input: unknown) => activityReportSchema.parse(input);
/** The SQL text and values of the n-th raw statement. */
const statement = (n: number) => mockExecuteRaw.mock.calls[n][0] as unknown as Prisma.Sql;

describe("recordActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindMany.mockResolvedValue([]);
  });

  it("does nothing for an empty report", async () => {
    expect(await recordActivity("u1", report({}), NOW)).toBe(0);
    expect(mockFindMany).not.toHaveBeenCalled();
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("counts reading time only for published articles", async () => {
    mockFindMany.mockResolvedValue([{ id: "articleaaaa1" }]);
    const kept = await recordActivity(
      "u1",
      report({ reading: [{ articleId: "articleaaaa1", seconds: 30 }, { articleId: "articlebbbb2", seconds: 40 }] }),
      NOW
    );

    expect(kept).toBe(30);
    expect(mockFindMany.mock.calls[0][0].where).toEqual({
      id: { in: ["articleaaaa1", "articlebbbb2"] },
      status: "PUBLISHED",
    });
    expect(mockTransaction.mock.calls[0][0]).toHaveLength(2);
    expect(statement(0).values).toContain(30);
    expect(statement(1).sql).toContain('INSERT INTO "UserArticleReadingTime"');
    expect(statement(1).values).toContain("articleaaaa1");
    expect(statement(1).values).not.toContain("articlebbbb2");
  });

  it("writes the counters in column order without asking for articles", async () => {
    await recordActivity("u1", report({ counts: { wordLookups: 3, dictationChecks: 2, dictationCorrect: 1 } }), NOW);

    expect(mockFindMany).not.toHaveBeenCalled();
    expect(mockTransaction.mock.calls[0][0]).toHaveLength(1);
    const sql = statement(0);
    expect(sql.sql).toContain('ON CONFLICT ("userId", "day") DO UPDATE');
    expect(sql.sql).toContain('LEAST("UserDailyActivity"."wordLookups" + EXCLUDED."wordLookups", 100000)');
    // userId, day, readingSeconds, then the eight counters, then updatedAt.
    expect(sql.values).toEqual(["u1", "2026-12-31", 0, 3, 0, 0, 2, 1, 0, 0, 0, NOW, 86400]);
  });

  it("files activity after 17:00 UTC under the next Vietnamese day", async () => {
    await recordActivity("u1", report({ counts: { wordLookups: 1 } }), new Date("2026-12-31T17:30:00Z"));
    expect(statement(0).values[1]).toBe("2027-01-01");
  });

  it("writes nothing when every article in the report is unpublished", async () => {
    const kept = await recordActivity("u1", report({ reading: [{ articleId: "articlebbbb2", seconds: 40 }] }), NOW);
    expect(kept).toBe(0);
    expect(mockTransaction).not.toHaveBeenCalled();
  });
});

describe("touchLastActive", () => {
  beforeEach(() => vi.clearAllMocks());

  it("updates only when the last note is older than the touch interval", async () => {
    await touchLastActive("u1", NOW);
    const sql = statement(0);
    expect(sql.sql).toContain('"lastActiveAt" IS NULL OR "lastActiveAt" <');
    expect(sql.values).toEqual([NOW, "u1", new Date(NOW.getTime() - TOUCH_EVERY_MS)]);
  });
});

describe("recordLogin", () => {
  beforeEach(() => vi.clearAllMocks());

  it("notes the time and method of a sign-in", async () => {
    mockUserUpdate.mockResolvedValue({ id: "u1" });
    await recordLogin("u1", "google", NOW);
    expect(mockUserUpdate.mock.calls[0][0]).toMatchObject({
      where: { id: "u1" },
      data: { lastLoginAt: NOW, lastLoginMethod: "google", lastActiveAt: NOW },
    });
  });

  it("never throws, so a failure cannot block signing in", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockUserUpdate.mockRejectedValue(new Error("db down"));
    await expect(recordLogin("u1", "password", NOW)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
