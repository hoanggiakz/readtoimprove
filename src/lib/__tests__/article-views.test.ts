// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    article: { findUnique: vi.fn(), update: vi.fn((a) => ({ op: "update", ...a })), findMany: vi.fn() },
    articleView: {
      findFirst: vi.fn(),
      create: vi.fn((a) => ({ op: "create", ...a })),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth-secret", () => ({ resolveAuthSecret: () => "test-secret" }));

import { getViewStats, isBotUserAgent, recordArticleView, vietnamDay, visitorHash } from "@/lib/article-views";

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("isBotUserAgent", () => {
  it.each([
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
    "curl/8.4.0",
    "python-requests/2.31.0",
    "",
    null,
  ])("treats %j as a bot", (ua) => {
    expect(isBotUserAgent(ua)).toBe(true);
  });

  it.each([
    CHROME,
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 Zalo android/12100 ZaloTheme/light ZaloLanguage/vn",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 [FBAN/FBIOS;FBAV/490.0.0]",
  ])("counts a reader using %s", (ua) => {
    expect(isBotUserAgent(ua)).toBe(false);
  });
});

describe("vietnamDay and visitorHash", () => {
  it("uses the calendar day in Vietnam", () => {
    expect(vietnamDay(new Date("2026-12-20T16:59:00Z"))).toBe("2026-12-20");
    expect(vietnamDay(new Date("2026-12-20T17:00:00Z"))).toBe("2026-12-21");
  });

  it("gives the same visitor a new identity every day and never contains the IP", () => {
    const a = visitorHash("203.0.113.9", CHROME, "2026-12-21", "s");
    expect(visitorHash("203.0.113.9", CHROME, "2026-12-21", "s")).toBe(a);
    expect(visitorHash("203.0.113.9", CHROME, "2026-12-22", "s")).not.toBe(a);
    expect(visitorHash("203.0.113.10", CHROME, "2026-12-21", "s")).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("recordArticleView", () => {
  const input = { articleId: "art1234567890", ip: "203.0.113.9", userAgent: CHROME, now: new Date("2026-12-21T05:00:00Z") };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.article.findUnique.mockResolvedValue({ status: "PUBLISHED" });
    mockPrisma.articleView.findFirst.mockResolvedValue(null);
    mockPrisma.$transaction.mockResolvedValue([]);
  });

  it("counts the first read of the day and stores only a hash", async () => {
    await expect(recordArticleView(input)).resolves.toBe("counted");

    const created = mockPrisma.articleView.create.mock.calls[0][0].data;
    expect(created.ipAddress).toBe(visitorHash(input.ip, CHROME, "2026-12-21", "test-secret"));
    expect(JSON.stringify(created)).not.toContain(input.ip);
    expect(created.userAgent).toBeUndefined();
    expect(mockPrisma.article.update.mock.calls[0][0]).toMatchObject({
      where: { id: input.articleId },
      data: { viewsCount: { increment: 1 } },
    });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("does not count the same visitor twice on one day", async () => {
    mockPrisma.articleView.findFirst.mockResolvedValue({ id: "v1" });

    await expect(recordArticleView(input)).resolves.toBe("duplicate");
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("skips bots without touching the database", async () => {
    await expect(recordArticleView({ ...input, userAgent: "Googlebot/2.1" })).resolves.toBe("skipped");
    expect(mockPrisma.article.findUnique).not.toHaveBeenCalled();
  });

  it.each([null, { status: "DRAFT" }, { status: "ARCHIVED" }])("skips an article that is not published (%j)", async (row) => {
    mockPrisma.article.findUnique.mockResolvedValue(row);

    await expect(recordArticleView(input)).resolves.toBe("skipped");
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });
});

describe("getViewStats", () => {
  it("returns the period totals and the most-read articles in order", async () => {
    mockPrisma.articleView.count.mockResolvedValueOnce(3).mockResolvedValueOnce(20).mockResolvedValueOnce(45);
    mockPrisma.articleView.groupBy.mockResolvedValue([
      { articleId: "b", _count: { _all: 12 } },
      { articleId: "gone", _count: { _all: 5 } },
      { articleId: "a", _count: { _all: 3 } },
    ]);
    mockPrisma.article.findMany.mockResolvedValue([
      { id: "a", slug: "a-slug", titleEn: "A" },
      { id: "b", slug: "b-slug", titleEn: "B" },
    ]);

    const stats = await getViewStats(new Date("2026-12-21T05:00:00Z"));

    expect(stats).toMatchObject({ today: 3, last7Days: 20, last30Days: 45 });
    expect(stats.topArticles).toEqual([
      { id: "b", slug: "b-slug", titleEn: "B", views: 12 },
      { id: "a", slug: "a-slug", titleEn: "A", views: 3 },
    ]);
    // "Today" starts at midnight in Vietnam.
    expect(mockPrisma.articleView.count.mock.calls[0][0].where.viewedAt.gte.toISOString()).toBe("2026-12-20T17:00:00.000Z");
  });
});
