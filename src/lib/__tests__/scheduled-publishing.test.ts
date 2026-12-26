// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ArticleStatus } from "@prisma/client";

const { mockPrisma, mockLogAudit, mockRevalidatePath, mockQueueAudio } = vi.hoisted(() => ({
  mockPrisma: {
    article: {
      findMany: vi.fn(),
      updateMany: vi.fn((args: { where: { id: string }; data: unknown }) => ({ op: "updateMany", ...args })),
    },
    // Each queued updateMany reports one changed row unless a test overrides it.
    $transaction: vi.fn((ops: unknown[]) => Promise.resolve(ops.map(() => ({ count: 1 })))),
  },
  mockLogAudit: vi.fn().mockResolvedValue(undefined),
  mockRevalidatePath: vi.fn(),
  mockQueueAudio: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/security", () => ({ logAudit: mockLogAudit }));
vi.mock("next/cache", () => ({ revalidatePath: mockRevalidatePath }));
vi.mock("@/lib/audio/auto", () => ({ queueAudio: mockQueueAudio }));

import { publishDueArticles } from "@/lib/scheduled-publishing";

describe("publishDueArticles", () => {
  const now = new Date("2026-12-17T10:00:00.000Z");

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("queries only DRAFT/PENDING_REVIEW articles scheduled at or before now", async () => {
    mockPrisma.article.findMany.mockResolvedValue([]);

    await publishDueArticles({ trigger: "CRON", now });

    expect(mockPrisma.article.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: { in: [ArticleStatus.DRAFT, ArticleStatus.PENDING_REVIEW] },
          scheduledAt: { lte: now },
        },
      })
    );
  });

  it("does nothing when no article is due", async () => {
    mockPrisma.article.findMany.mockResolvedValue([]);

    const result = await publishDueArticles({ trigger: "CRON", now });

    expect(result).toEqual({ publishedCount: 0, articleIds: [] });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockLogAudit).not.toHaveBeenCalled();
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it("publishes due articles with publishedAt = scheduledAt and clears scheduledAt", async () => {
    const scheduledAt = new Date("2026-12-17T09:00:00.000Z");
    mockPrisma.article.findMany.mockResolvedValue([
      { id: "a1", slug: "first-article", scheduledAt },
      { id: "a2", slug: "second-article", scheduledAt },
    ]);

    const result = await publishDueArticles({ trigger: "CRON", now });

    expect(result).toEqual({ publishedCount: 2, articleIds: ["a1", "a2"] });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockPrisma.article.updateMany).toHaveBeenCalledWith({
      where: {
        id: "a1",
        status: { in: [ArticleStatus.DRAFT, ArticleStatus.PENDING_REVIEW] },
        scheduledAt,
      },
      data: { status: ArticleStatus.PUBLISHED, publishedAt: scheduledAt, scheduledAt: null },
    });
  });

  it("skips articles changed by someone else between the read and the write", async () => {
    mockPrisma.article.findMany.mockResolvedValue([
      { id: "a1", slug: "still-due", scheduledAt: now },
      { id: "a2", slug: "archived-meanwhile", scheduledAt: now },
    ]);
    mockPrisma.$transaction.mockResolvedValueOnce([{ count: 1 }, { count: 0 }]);

    const result = await publishDueArticles({ trigger: "CRON", now });

    expect(result).toEqual({ publishedCount: 1, articleIds: ["a1"] });
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ details: { trigger: "CRON", publishedCount: 1, articleIds: ["a1"] } })
    );
    const paths = mockRevalidatePath.mock.calls.map((c) => c[0]);
    expect(paths).toContain("/articles/still-due");
    expect(paths).not.toContain("/articles/archived-meanwhile");
    // Audio is queued only for what this run published.
    expect(mockQueueAudio).toHaveBeenCalledWith(["a1"]);
  });

  it("writes no audit entry when an overlapping run already published everything", async () => {
    mockPrisma.article.findMany.mockResolvedValue([
      { id: "a1", slug: "first-article", scheduledAt: now },
    ]);
    mockPrisma.$transaction.mockResolvedValueOnce([{ count: 0 }]);

    const result = await publishDueArticles({ trigger: "CRON", now });

    expect(result).toEqual({ publishedCount: 0, articleIds: [] });
    expect(mockLogAudit).not.toHaveBeenCalled();
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it("records the trigger and actor in the audit log", async () => {
    mockPrisma.article.findMany.mockResolvedValue([
      { id: "a1", slug: "first-article", scheduledAt: now },
    ]);

    await publishDueArticles({ trigger: "ADMIN_MANUAL", actorUserId: "admin-1", now });

    expect(mockLogAudit).toHaveBeenCalledWith({
      userId: "admin-1",
      action: "SCHEDULED_ARTICLES_PROCESSED",
      entity: "Article",
      details: { trigger: "ADMIN_MANUAL", publishedCount: 1, articleIds: ["a1"] },
    });
  });

  it("revalidates public listings and each published article page", async () => {
    mockPrisma.article.findMany.mockResolvedValue([
      { id: "a1", slug: "first-article", scheduledAt: now },
    ]);

    await publishDueArticles({ trigger: "CRON", now });

    const paths = mockRevalidatePath.mock.calls.map((c) => c[0]);
    expect(paths).toEqual(
      expect.arrayContaining(["/", "/articles", "/sitemap.xml", "/articles/first-article"])
    );
  });
});
