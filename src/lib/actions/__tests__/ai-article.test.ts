// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AiArticleOutput } from "@/lib/ai/bilingual-article";

const { mockPrisma, mockGenerate, mockRateLimit } = vi.hoisted(() => {
  const tx = {
    vocabulary: { findFirst: vi.fn(), create: vi.fn() },
    article: { create: vi.fn() },
  };
  return {
    mockPrisma: {
      tx,
      category: { findMany: vi.fn() },
      article: { findUnique: vi.fn(), findFirst: vi.fn() },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    },
    mockGenerate: vi.fn(),
    mockRateLimit: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/security", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ id: "admin-1" }),
  logAudit: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ai/generate-article", async () => {
  class AiGenerationError extends Error {}
  return { AiGenerationError, generateBilingualArticle: mockGenerate };
});

import { generateAiArticleAction } from "@/lib/actions/ai-article";
import { AiGenerationError } from "@/lib/ai/generate-article";
import { logAudit } from "@/lib/security";

const validInput = {
  sourceName: "VnExpress International",
  sourceUrl: "https://e.vnexpress.net/news/business/example-123.html",
  sourceText: "A".repeat(400),
  targetLevel: "B2",
};

const aiOutput: AiArticleOutput = {
  titleEn: "AEON Mall Wins Shoppers With Free Comforts",
  titleVi: "AEON Mall hút khách nhờ tiện ích miễn phí",
  excerptEn: "Free parking keeps families coming back.",
  excerptVi: "Bãi đỗ xe miễn phí giữ chân các gia đình.",
  cefrLevel: "B2",
  categorySlugs: ["economy"],
  sentences: [
    { textEn: "Free parking attracts many families.", textVi: "Bãi đỗ xe miễn phí thu hút nhiều gia đình.", startsParagraph: true },
    { textEn: "Shoppers also enjoy rest areas.", textVi: "Người mua sắm cũng thích khu nghỉ ngơi.", startsParagraph: false },
  ],
  vocabulary: [
    {
      sentenceIndex: 0,
      word: "attracts",
      lemma: "attract",
      ipa: "/əˈtrækt/",
      pos: "verb",
      meaningVi: "thu hút",
      cefrLevel: "B1",
      exampleEn: "The park attracts tourists.",
      exampleVi: "Công viên thu hút du khách.",
    },
  ],
};

describe("generateAiArticleAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRateLimit.mockResolvedValue({ success: true });
    mockPrisma.category.findMany.mockResolvedValue([{ id: "cat-econ", slug: "economy", nameEn: "Economy" }]);
    mockPrisma.article.findUnique.mockResolvedValue(null);
    mockPrisma.article.findFirst.mockResolvedValue(null);
    mockPrisma.$transaction.mockImplementation((fn: (t: typeof mockPrisma.tx) => unknown) => fn(mockPrisma.tx));
    mockPrisma.tx.vocabulary.findFirst.mockResolvedValue(null);
    mockPrisma.tx.vocabulary.create.mockResolvedValue({ id: "vocab-new" });
    mockPrisma.tx.article.create.mockImplementation((args: { data: { slug: string } }) =>
      Promise.resolve({ id: "art-1", slug: args.data.slug })
    );
    mockGenerate.mockResolvedValue({ output: aiOutput, model: "gemini-test-model", inputTokens: 1000, outputTokens: 3000 });
  });

  it("rejects a source text that is too short without calling the AI", async () => {
    const result = await generateAiArticleAction({ ...validInput, sourceText: "short" });
    expect(result.success).toBe(false);
    expect(result.errors?.sourceText).toBeDefined();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("stops when the hourly limit is reached", async () => {
    mockRateLimit.mockResolvedValue({ success: false });
    const result = await generateAiArticleAction(validInput);
    expect(result.success).toBe(false);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("returns the generator's message when generation fails", async () => {
    mockGenerate.mockRejectedValue(new AiGenerationError("Chưa cấu hình GEMINI_API_KEY trên máy chủ."));
    const result = await generateAiArticleAction(validInput);
    expect(result).toEqual({ success: false, error: "Chưa cấu hình GEMINI_API_KEY trên máy chủ." });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("saves the article as a DRAFT with sentences, highlights and categories", async () => {
    const result = await generateAiArticleAction(validInput);

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ id: "art-1", vocabularyCount: 1, droppedVocabulary: [] });

    const data = mockPrisma.tx.article.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      status: "DRAFT",
      slug: "aeon-mall-wins-shoppers-with-free-comforts",
      sourceUrl: validInput.sourceUrl,
      cefrLevel: "B2",
    });
    expect(data.categories.create).toEqual([{ category: { connect: { id: "cat-econ" } } }]);
    expect(data.sentences.create).toHaveLength(2);
    expect(data.sentences.create[0].vocabularies.create).toEqual([
      { vocabularyId: "vocab-new", startOffset: 13, endOffset: 21, highlightedText: "attracts" },
    ]);
  });

  it("stops before the AI call when the source URL was already used", async () => {
    const existing = { id: "art-old", slug: "old-article", titleEn: "Old article" };
    mockPrisma.article.findFirst.mockResolvedValue(existing);

    const result = await generateAiArticleAction({ ...validInput, sourceUrl: `${validInput.sourceUrl}/` });

    expect(result).toMatchObject({ success: false, duplicateOf: existing });
    expect(mockPrisma.article.findFirst.mock.calls[0][0].where.sourceUrl.in).toContain(validInput.sourceUrl);
    expect(mockRateLimit).not.toHaveBeenCalled();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("creates another article from the same source once the admin confirms", async () => {
    mockPrisma.article.findFirst.mockResolvedValue({ id: "art-old", slug: "old-article", titleEn: "Old article" });

    const result = await generateAiArticleAction({ ...validInput, allowDuplicate: true });

    expect(result.success).toBe(true);
    expect(mockPrisma.article.findFirst).not.toHaveBeenCalled();
  });

  it("retries a failed save once and keeps the AI answer", async () => {
    mockPrisma.$transaction.mockRejectedValueOnce(new Error("connection reset"));

    const result = await generateAiArticleAction(validInput);

    expect(result.success).toBe(true);
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
  });

  it("returns a readable error when the save keeps failing", async () => {
    mockPrisma.$transaction.mockRejectedValue(new Error("database down"));

    const result = await generateAiArticleAction(validInput);

    expect(result).toEqual({
      success: false,
      error: "AI đã soạn xong nhưng không lưu được vào cơ sở dữ liệu. Vui lòng thử lại sau ít phút.",
    });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
    expect(logAudit).not.toHaveBeenCalled();
  });

  it("reuses an existing Word Bank entry and avoids a taken slug", async () => {
    mockPrisma.tx.vocabulary.findFirst.mockResolvedValue({ id: "vocab-old" });
    mockPrisma.article.findUnique.mockImplementation((args: { where: { slug: string } }) =>
      Promise.resolve(args.where.slug === "aeon-mall-wins-shoppers-with-free-comforts" ? { id: "other" } : null)
    );

    await generateAiArticleAction(validInput);

    expect(mockPrisma.tx.vocabulary.create).not.toHaveBeenCalled();
    const data = mockPrisma.tx.article.create.mock.calls[0][0].data;
    expect(data.slug).toBe("aeon-mall-wins-shoppers-with-free-comforts-2");
    expect(data.sentences.create[0].vocabularies.create[0].vocabularyId).toBe("vocab-old");
  });
});
