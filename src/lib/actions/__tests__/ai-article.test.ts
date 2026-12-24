// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AiArticleOutput } from "@/lib/ai/bilingual-article";

const { mockPrisma, mockGenerate, mockRateLimit, mockFetchSource, mockQueue } = vi.hoisted(() => {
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
    mockFetchSource: vi.fn(),
    mockQueue: {
      enabled: vi.fn(() => true),
      enqueueArticleJob: vi.fn(async () => "job123"),
      findOpenArticleJob: vi.fn(async (): Promise<{ id: string } | null> => null),
      listArticleJobs: vi.fn(async () => []),
    },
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

vi.mock("@/lib/ai-jobs/auth", () => ({ isArticleQueueEnabled: mockQueue.enabled }));
vi.mock("@/lib/ai-jobs/queue", () => ({
  enqueueArticleJob: mockQueue.enqueueArticleJob,
  findOpenArticleJob: mockQueue.findOpenArticleJob,
  listArticleJobs: mockQueue.listArticleJobs,
}));
vi.mock("@/lib/source-article", async () => {
  class SourceFetchError extends Error {}
  return { SourceFetchError, fetchSourceArticle: mockFetchSource };
});

import { fetchSourceArticleAction, generateAiArticleAction, queueAiArticleAction } from "@/lib/actions/ai-article";
import { SourceFetchError } from "@/lib/source-article";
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
    mockPrisma.category.findMany.mockResolvedValue([
      { id: "cat-econ", slug: "economy", nameEn: "Economy", nameVi: "Kinh tế" },
    ]);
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

  it("returns a preview grouped into paragraphs for the confirm step", async () => {
    const result = await generateAiArticleAction({ ...validInput, thumbnailUrl: "https://cdn.example.com/a.jpg" });

    expect(result.data?.preview).toEqual({
      titleEn: aiOutput.titleEn,
      titleVi: aiOutput.titleVi,
      excerptVi: aiOutput.excerptVi,
      cefrLevel: "B2",
      thumbnailUrl: "https://cdn.example.com/a.jpg",
      sourceName: "VnExpress International",
      categories: ["Kinh tế"],
      paragraphs: [
        {
          en: "Free parking attracts many families. Shoppers also enjoy rest areas.",
          vi: "Bãi đỗ xe miễn phí thu hút nhiều gia đình. Người mua sắm cũng thích khu nghỉ ngơi.",
        },
      ],
      words: ["attracts"],
    });
  });

  it("labels the article with the level the admin chose, not the AI's estimate", async () => {
    mockGenerate.mockResolvedValue({ output: { ...aiOutput, cefrLevel: "B2" }, model: "m", inputTokens: 1, outputTokens: 1 });

    const result = await generateAiArticleAction({ ...validInput, targetLevel: "B1" });

    expect(mockPrisma.tx.article.create.mock.calls[0][0].data.cefrLevel).toBe("B1");
    expect(result.data?.preview.cefrLevel).toBe("B1");
  });

  it("stores the source link without tracking parameters and checks duplicates with it", async () => {
    await generateAiArticleAction({ ...validInput, sourceUrl: `${validInput.sourceUrl}?utm_source=chatgpt.com&fbclid=x` });

    expect(mockPrisma.article.findFirst.mock.calls[0][0].where.sourceUrl.in).toContain(validInput.sourceUrl);
    expect(mockPrisma.tx.article.create.mock.calls[0][0].data.sourceUrl).toBe(validInput.sourceUrl);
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

describe("fetchSourceArticleAction", () => {
  const article = {
    url: "https://e.vnexpress.net/news/business/example-123.html",
    title: "Example",
    sourceName: "VnExpress International",
    publishedAt: "2026-12-21T08:28:25.000Z",
    imageUrl: "https://vcdn.example.com/a.jpg",
    text: "A".repeat(400),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockRateLimit.mockResolvedValue({ success: true });
    mockFetchSource.mockResolvedValue(article);
  });

  it("drops tracking parameters before reading the link", async () => {
    await fetchSourceArticleAction(`${article.url}?utm_source=chatgpt.com`);

    expect(mockFetchSource).toHaveBeenCalledWith(article.url);
  });

  it("returns the extracted article", async () => {
    const result = await fetchSourceArticleAction(` ${article.url} `);

    expect(result).toEqual({ success: true, data: article });
    expect(mockFetchSource).toHaveBeenCalledWith(article.url);
    expect(mockRateLimit).toHaveBeenCalledWith("ai-source:admin-1", 40, 3600);
  });

  it.each([42, "", "not a link", "javascript:alert(1)"])("rejects %j without fetching", async (input) => {
    const result = await fetchSourceArticleAction(input);

    expect(result.success).toBe(false);
    expect(mockFetchSource).not.toHaveBeenCalled();
  });

  it("passes on the reader's message", async () => {
    mockFetchSource.mockRejectedValue(new SourceFetchError("Link này trỏ tới địa chỉ nội bộ nên không được phép tải."));

    const result = await fetchSourceArticleAction("http://intranet.example/a");

    expect(result).toEqual({ success: false, error: "Link này trỏ tới địa chỉ nội bộ nên không được phép tải." });
  });

  it("hides unexpected errors", async () => {
    mockFetchSource.mockRejectedValue(new Error("socket hang up at 10.0.0.5"));

    const result = await fetchSourceArticleAction(article.url);

    expect(result.success).toBe(false);
    expect(result.error).not.toMatch(/10\.0\.0\.5/);
  });

  it("stops when the hourly limit is reached", async () => {
    mockRateLimit.mockResolvedValue({ success: false });

    const result = await fetchSourceArticleAction(article.url);

    expect(result.success).toBe(false);
    expect(mockFetchSource).not.toHaveBeenCalled();
  });
});

describe("queueAiArticleAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQueue.enabled.mockReturnValue(true);
    mockQueue.findOpenArticleJob.mockResolvedValue(null);
    mockPrisma.article.findFirst.mockResolvedValue(null);
    mockRateLimit.mockResolvedValue({ success: true });
    mockPrisma.category.findMany.mockResolvedValue([{ slug: "economy", nameEn: "Economy", description: null }]);
  });

  it("hands the article to Muse without calling Gemini", async () => {
    const result = await queueAiArticleAction(validInput);

    expect(result).toEqual({ success: true, data: { jobId: "job123" } });
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(mockQueue.enqueueArticleJob).toHaveBeenCalledWith({
      adminId: "admin-1",
      request: expect.objectContaining({ sourceUrl: validInput.sourceUrl, targetLevel: "B2" }),
      categories: [{ slug: "economy", nameEn: "Economy", description: null }],
    });
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "ARTICLE_AI_QUEUED", entityId: "job123" }));
  });

  it("says so when the queue is off", async () => {
    mockQueue.enabled.mockReturnValue(false);
    const result = await queueAiArticleAction(validInput);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/STUDY_DATA_AI=queue/);
    expect(mockQueue.enqueueArticleJob).not.toHaveBeenCalled();
  });

  it("stops at an article already made from the link, unless the admin confirms", async () => {
    mockPrisma.article.findFirst.mockResolvedValue({ id: "a1", slug: "s", titleEn: "Old" });
    const result = await queueAiArticleAction(validInput);
    expect(result.duplicateOf).toEqual({ id: "a1", slug: "s", titleEn: "Old" });
    expect(mockQueue.enqueueArticleJob).not.toHaveBeenCalled();

    expect((await queueAiArticleAction({ ...validInput, allowDuplicate: true })).success).toBe(true);
  });

  it("never queues the same link twice while Muse is still on it", async () => {
    mockQueue.findOpenArticleJob.mockResolvedValue({ id: "job1" });
    const result = await queueAiArticleAction({ ...validInput, allowDuplicate: true });
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(/đang chờ Muse/) });
    expect(mockRateLimit).not.toHaveBeenCalled();
  });

  it("counts against the same hourly limit as Gemini", async () => {
    mockRateLimit.mockResolvedValue({ success: false });
    expect((await queueAiArticleAction(validInput)).success).toBe(false);
    expect(mockRateLimit).toHaveBeenCalledWith("ai-article:admin-1", 10, 3600);
    expect(mockQueue.enqueueArticleJob).not.toHaveBeenCalled();
  });
});
