// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ArticleStatus } from "@prisma/client";

const { mockPrisma, mockLogAudit, mockRevalidatePath } = vi.hoisted(() => ({
  mockPrisma: {
    article: {
      findMany: vi.fn(),
      update: vi.fn((args: { where: { id: string }; data: unknown }) => ({ op: "update", ...args })),
    },
    $transaction: vi.fn((ops: unknown[]) => Promise.resolve(ops)),
  },
  mockLogAudit: vi.fn().mockResolvedValue(undefined),
  mockRevalidatePath: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/security", () => ({ logAudit: mockLogAudit }));
vi.mock("next/cache", () => ({ revalidatePath: mockRevalidatePath }));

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
    expect(mockPrisma.article.update).toHaveBeenCalledWith({
      where: { id: "a1" },
      data: { status: ArticleStatus.PUBLISHED, publishedAt: scheduledAt, scheduledAt: null },
    });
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
