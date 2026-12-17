// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ArticleStatus } from "@prisma/client";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    article: {
      findUnique: vi.fn(),
      update: vi.fn((args: { where: { id: string }; data: Record<string, unknown> }) =>
        Promise.resolve({ id: args.where.id, ...args.data })
      ),
    },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/security", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ id: "admin-1" }),
  logAudit: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { setArticleStatusAction } from "@/lib/actions/admin";

const pastSchedule = new Date("2026-12-01T00:00:00.000Z");

function articleWith(status: ArticleStatus, scheduledAt: Date | null = pastSchedule) {
  return {
    id: "art-1",
    status,
    scheduledAt,
    publishedAt: status === ArticleStatus.DRAFT ? null : new Date("2026-11-30T00:00:00.000Z"),
  };
}

function lastUpdateData() {
  const calls = mockPrisma.article.update.mock.calls;
  return calls[calls.length - 1][0].data;
}

describe("setArticleStatusAction: scheduledAt handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("clears scheduledAt when an article is published manually before its schedule", async () => {
    mockPrisma.article.findUnique.mockResolvedValue(articleWith(ArticleStatus.DRAFT));

    await setArticleStatusAction("art-1", ArticleStatus.PUBLISHED);

    expect(lastUpdateData()).toMatchObject({ status: ArticleStatus.PUBLISHED, scheduledAt: null });
  });

  it("clears scheduledAt when an article is archived", async () => {
    mockPrisma.article.findUnique.mockResolvedValue(articleWith(ArticleStatus.PUBLISHED));

    await setArticleStatusAction("art-1", ArticleStatus.ARCHIVED);

    expect(lastUpdateData()).toMatchObject({ status: ArticleStatus.ARCHIVED, scheduledAt: null });
  });

  it("clears a stale scheduledAt when an archived article is moved back to DRAFT", async () => {
    mockPrisma.article.findUnique.mockResolvedValue(articleWith(ArticleStatus.ARCHIVED));

    await setArticleStatusAction("art-1", ArticleStatus.DRAFT);

    expect(lastUpdateData()).toMatchObject({ status: ArticleStatus.DRAFT, scheduledAt: null });
  });

  it("keeps the schedule when a draft is submitted for review", async () => {
    mockPrisma.article.findUnique.mockResolvedValue(articleWith(ArticleStatus.DRAFT));

    await setArticleStatusAction("art-1", ArticleStatus.PENDING_REVIEW);

    expect(lastUpdateData()).not.toHaveProperty("scheduledAt");
  });
});
