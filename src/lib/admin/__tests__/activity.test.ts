// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  userFindMany: vi.fn(),
  userFindUnique: vi.fn(),
  activityGroupBy: vi.fn(),
  activityAggregate: vi.fn(),
  activityFindMany: vi.fn(),
  historyGroupBy: vi.fn(),
  historyFindMany: vi.fn(),
  savedGroupBy: vi.fn(),
  savedCount: vi.fn(),
  savedFindMany: vi.fn(),
  usageGroupBy: vi.fn(),
  usageFindMany: vi.fn(),
  timeGroupBy: vi.fn(),
  articleFindMany: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: db.userFindMany, findUnique: db.userFindUnique },
    userDailyActivity: { groupBy: db.activityGroupBy, aggregate: db.activityAggregate, findMany: db.activityFindMany },
    readingHistory: { groupBy: db.historyGroupBy, findMany: db.historyFindMany },
    userSavedVocabulary: { groupBy: db.savedGroupBy, count: db.savedCount, findMany: db.savedFindMany },
    userDailyUsage: { groupBy: db.usageGroupBy, findMany: db.usageFindMany },
    userArticleReadingTime: { groupBy: db.timeGroupBy },
    article: { findMany: db.articleFindMany },
  },
}));

import { getActivityOverview, getUserActivity } from "@/lib/admin/activity";

const NOW = new Date("2026-12-31T10:00:00Z");
const day = (d: string) => new Date(`${d}T00:00:00Z`);

describe("getActivityOverview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.userFindMany.mockResolvedValue([
      {
        id: "u1",
        name: "An",
        email: "an@example.test",
        role: "USER",
        isActive: true,
        createdAt: new Date("2026-12-30T00:00:00Z"),
        lastActiveAt: new Date("2026-12-31T09:00:00Z"),
        lastLoginAt: null,
        lastLoginMethod: null,
        _count: { savedVocabulary: 12 },
      },
      {
        id: "u2",
        name: "Bình",
        email: "binh@example.test",
        role: "USER",
        isActive: true,
        createdAt: new Date("2025-01-01T00:00:00Z"),
        lastActiveAt: new Date("2026-11-01T00:00:00Z"),
        lastLoginAt: null,
        lastLoginMethod: null,
        _count: { savedVocabulary: 0 },
      },
    ]);
    db.activityGroupBy.mockImplementation(async ({ by }: { by: string[] }) =>
      by[0] === "userId"
        ? [{ userId: "u1", _sum: { readingSeconds: 1500, wordLookups: 4, dictationChecks: 3, dictationCorrect: 2 } }]
        : [
            { day: day("2026-12-30"), _sum: { readingSeconds: 600 }, _count: { _all: 1 } },
            { day: day("2026-12-31"), _sum: { readingSeconds: 929 }, _count: { _all: 2 } },
          ]
    );
    db.historyGroupBy.mockResolvedValue([
      { userId: "u1", completed: false, _count: { _all: 2 } },
      { userId: "u1", completed: true, _count: { _all: 1 } },
    ]);
    db.savedGroupBy.mockResolvedValue([{ userId: "u1", _count: { _all: 5 } }]);
    db.usageGroupBy.mockResolvedValue([{ userId: "u1", _sum: { count: 2 } }]);
    db.activityAggregate.mockResolvedValue({ _min: { day: day("2026-12-30") } });
  });

  it("joins every source into one row per account", async () => {
    const o = await getActivityOverview(7, { now: NOW });
    const an = o.rows.find((r) => r.id === "u1")!;
    expect(an.totals).toMatchObject({ readingSeconds: 1500, wordLookups: 4, dictationChecks: 3, pronunciationChecks: 2 });
    expect(an).toMatchObject({ articlesOpened: 3, articlesCompleted: 1, savedInPeriod: 5, savedTotal: 12 });
    expect(o.rows.find((r) => r.id === "u2")!.totals.readingSeconds).toBe(0);

    expect(o).toMatchObject({ accounts: 2, activeAccounts: 1, newAccounts: 1, articlesOpened: 3, savedInPeriod: 5 });
    expect(o.totals.readingSeconds).toBe(1500);
    expect(o.trackingSince).toBe("2026-12-30");
  });

  it("fills a point for each day, in whole minutes", async () => {
    const o = await getActivityOverview(7, { now: NOW });
    expect(o.readingMinutesByDay).toHaveLength(7);
    expect(o.readingMinutesByDay.slice(-2)).toEqual([
      { day: "2026-12-30", value: 10 },
      { day: "2026-12-31", value: 15 },
    ]);
    expect(o.learnersByDay.at(-1)).toEqual({ day: "2026-12-31", value: 2 });
    expect(o.readingMinutesByDay[0].value).toBe(0);
  });

  it("leaves admins out unless asked", async () => {
    await getActivityOverview(7, { now: NOW });
    expect(db.userFindMany.mock.calls[0][0].where).toEqual({ role: "USER" });
    expect(db.activityGroupBy.mock.calls[0][0].where.user).toEqual({ role: "USER" });

    vi.clearAllMocks();
    await getActivityOverview(7, { now: NOW, includeAdmins: true });
    expect(db.userFindMany.mock.calls[0][0].where).toEqual({});
  });

  it("filters dates from the first day of the period", async () => {
    await getActivityOverview(7, { now: NOW });
    expect(db.activityGroupBy.mock.calls[0][0].where.day).toEqual({ gte: day("2026-12-25") });
    expect(db.historyGroupBy.mock.calls[0][0].where.lastReadAt).toEqual({ gte: new Date("2026-12-24T17:00:00Z") });
  });
});

describe("getUserActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.userFindUnique.mockResolvedValue({
      id: "u1",
      name: "An",
      email: "an@example.test",
      role: "USER",
      isActive: true,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      lastActiveAt: null,
      lastLoginAt: null,
      lastLoginMethod: null,
      vocabLevel: "B1",
      googleId: "g-1",
      passwordHash: null,
      emailVerified: null,
      readingGoal: null,
      _count: { savedVocabulary: 3, favorites: 1, knownWords: 0, readingHistory: 4 },
    });
    db.activityFindMany.mockResolvedValue([
      { userId: "u1", day: day("2026-12-30"), readingSeconds: 120, wordLookups: 2, wordPageViews: 0, readAloudPlays: 1, dictationChecks: 0, dictationCorrect: 0, shadowingRecordings: 0 },
    ]);
    db.usageFindMany.mockResolvedValue([{ day: day("2026-12-31"), count: 3 }]);
    db.timeGroupBy.mockResolvedValue([
      { articleId: "a1", _sum: { seconds: 60 } },
      { articleId: "a2", _sum: { seconds: 300 } },
    ]);
    db.historyFindMany.mockResolvedValue([
      { articleId: "a1", readPercentage: 80, completed: true, lastReadAt: new Date("2026-12-30T03:00:00Z"), article: { slug: "s1", titleVi: "Bài 1", titleEn: "One" } },
    ]);
    db.articleFindMany.mockResolvedValue([{ id: "a2", slug: "s2", titleVi: "Bài 2", titleEn: "Two" }]);
    db.savedCount.mockResolvedValue(1);
    db.savedFindMany.mockResolvedValue([]);
  });

  it("returns null for an unknown account", async () => {
    db.userFindUnique.mockResolvedValue(null);
    expect(await getUserActivity("nope", 30, NOW)).toBeNull();
  });

  it("merges days with pronunciation checks and lists articles by time", async () => {
    const d = (await getUserActivity("u1", 7, NOW))!;
    expect(d.dayRows.map((r) => [r.day, r.readingSeconds, r.pronunciationChecks])).toEqual([
      ["2026-12-31", 0, 3],
      ["2026-12-30", 120, 0],
    ]);
    expect(d.totals).toMatchObject({ readingSeconds: 120, wordLookups: 2, readAloudPlays: 1, pronunciationChecks: 3 });
    expect(d.articles.map((a) => [a.articleId, a.seconds, a.readPercentage])).toEqual([
      ["a2", 300, null],
      ["a1", 60, 80],
    ]);
    expect(db.articleFindMany.mock.calls[0][0].where).toEqual({ id: { in: ["a2"] } });
    expect(d.user).toMatchObject({ hasGoogle: true, hasPassword: false, emailVerified: false, weeklyArticleGoal: null });
    expect(d.counts).toEqual({ savedTotal: 3, mastered: 1, favorites: 1, knownWords: 0, articlesEver: 4 });
  });
});
