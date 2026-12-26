// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ArticleStatus } from "@prisma/client";

const { mockPrisma, mockQueueAudio } = vi.hoisted(() => {
  const mockPrisma = {
    article: {
      findUnique: vi.fn(),
      update: vi.fn((args: { where: { id: string }; data: Record<string, unknown> }) =>
        Promise.resolve({ id: args.where.id, slug: "a", titleEn: "A", ...args.data })
      ),
    },
    sentence: {
      findUnique: vi.fn(),
      findMany: vi.fn(async () => [] as unknown[]),
      create: vi.fn(async () => ({ id: "s9" })),
      update: vi.fn(async (args: { where: { id: string } }) => ({ id: args.where.id })),
      delete: vi.fn(async () => ({})),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(mockPrisma)),
  };
  return { mockPrisma, mockQueueAudio: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/security", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ id: "admin-1" }),
  logAudit: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/public-cache", () => ({ revalidatePublicContent: vi.fn() }));
vi.mock("@/lib/glossary/auto", () => ({ queueStudyData: vi.fn() }));
vi.mock("@/lib/audio/auto", () => ({ queueAudio: mockQueueAudio }));

import {
  createSentenceAction,
  deleteSentenceAction,
  reorderSentencesAction,
  setArticleStatusAction,
  setParagraphStartAction,
  updateSentenceAction,
} from "@/lib/actions/admin";

const existing = { id: "s1", articleId: "art-1", orderIndex: 0, textEn: "Credit grew.", textVi: "Tín dụng tăng.", vocabularies: [] };

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.sentence.findUnique.mockResolvedValue(existing);
});

describe("audio hooks of the admin actions", () => {
  it("queue no audio when only the Vietnamese translation is edited", async () => {
    const result = await updateSentenceAction({ id: "s1", textEn: existing.textEn, textVi: "Tín dụng đã tăng." });
    expect(result.success).toBe(true);
    expect(mockQueueAudio).not.toHaveBeenCalled();
  });

  it("queue audio when the English sentence is edited", async () => {
    await updateSentenceAction({ id: "s1", textEn: "Credit grew fast.", textVi: existing.textVi });
    expect(mockQueueAudio).toHaveBeenCalledWith("art-1");
  });

  it("queue audio when a sentence is added, deleted or moved, but not for a paragraph break", async () => {
    mockPrisma.sentence.findUnique.mockResolvedValueOnce(null);
    await createSentenceAction({ articleId: "art-1", orderIndex: 3, textEn: "New.", textVi: "Mới." });
    await deleteSentenceAction("s1");
    await reorderSentencesAction({ articleId: "art-1", sentenceIds: ["s2", "s1"] });
    expect(mockQueueAudio.mock.calls).toEqual([["art-1"], ["art-1"], ["art-1"]]);

    mockQueueAudio.mockClear();
    await setParagraphStartAction({ id: "s1", startsParagraph: true });
    expect(mockQueueAudio).not.toHaveBeenCalled();
  });

  it("queue audio when an article is published, and not when it is archived", async () => {
    mockPrisma.article.findUnique.mockResolvedValue({ id: "art-1", status: ArticleStatus.DRAFT, scheduledAt: null, publishedAt: null });
    await setArticleStatusAction("art-1", ArticleStatus.PUBLISHED);
    expect(mockQueueAudio).toHaveBeenCalledWith("art-1");

    mockQueueAudio.mockClear();
    mockPrisma.article.findUnique.mockResolvedValue({ id: "art-1", status: ArticleStatus.PUBLISHED, scheduledAt: null, publishedAt: new Date() });
    await setArticleStatusAction("art-1", ArticleStatus.ARCHIVED);
    expect(mockQueueAudio).not.toHaveBeenCalled();
  });
});
