// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, mockGenerateGlossary } = vi.hoisted(() => ({
  mockPrisma: {
    article: { findUnique: vi.fn() },
    articleGlossary: { upsert: vi.fn((args: unknown) => ({ op: "upsert", args })) },
    articleLemma: {
      deleteMany: vi.fn((args: unknown) => ({ op: "deleteMany", args })),
      createMany: vi.fn((args: unknown) => ({ op: "createMany", args })),
    },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  },
  mockGenerateGlossary: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/glossary/generate", () => ({ generateGlossary: mockGenerateGlossary, generateLexemes: vi.fn() }));

import { buildArticleGlossary, hashSentences, lemmaForms } from "@/lib/glossary/service";
import type { GlossaryEntry } from "@/lib/glossary/types";

const word = (lemma: string, meaningVi = "nghĩa"): GlossaryEntry => ({ lemma, pos: "noun", kind: "word", ipa: null, meaningVi });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("lemmaForms", () => {
  it("groups the written forms of each lemma that has a word page", () => {
    const forms = lemmaForms({
      run: word("run"),
      running: word("run"),
      the: { ...word("the"), kind: "function" },
      vietnam: { ...word("Vietnam"), kind: "name" },
      "take off": word("take off"),
    });
    expect([...forms]).toEqual([["run", ["run", "running"]]]);
  });
});

describe("buildArticleGlossary", () => {
  const sentences = [{ textEn: "Banks run." }, { textEn: "The bank runs." }];

  it("keeps earlier meanings and asks Gemini only for new words", async () => {
    mockPrisma.article.findUnique.mockResolvedValue({
      sentences,
      glossary: { entries: { banks: word("bank", "các ngân hàng"), run: word("run"), gone: word("go") }, model: "old-model" },
    });
    mockGenerateGlossary.mockResolvedValue({
      entries: { the: { ...word("the"), kind: "function" }, bank: word("bank"), runs: word("run") },
      model: "gemini-test",
      inputTokens: 100,
      outputTokens: 50,
    });

    const result = await buildArticleGlossary("article-1");

    expect(mockGenerateGlossary).toHaveBeenCalledWith(["Banks run.", "The bank runs."], ["the", "bank", "runs"]);
    expect(result).toMatchObject({ words: 5, reused: 2, generated: 3, missing: 0, lemmas: 2, model: "gemini-test" });

    const saved = mockPrisma.articleGlossary.upsert.mock.calls[0][0] as { update: { entries: Record<string, unknown>; sourceHash: string } };
    // A word no longer in the article is dropped.
    expect(Object.keys(saved.update.entries).sort()).toEqual(["bank", "banks", "run", "runs", "the"]);
    expect(saved.update.sourceHash).toBe(hashSentences(["Banks run.", "The bank runs."]));
    expect(mockPrisma.articleLemma.deleteMany).toHaveBeenCalledWith({ where: { articleId: "article-1" } });
    expect(mockPrisma.articleLemma.createMany.mock.calls[0][0]).toEqual({
      data: [
        { articleId: "article-1", lemma: "bank", forms: ["banks", "bank"] },
        { articleId: "article-1", lemma: "run", forms: ["run", "runs"] },
      ],
    });
  });

  it("does not call Gemini when every word already has a meaning", async () => {
    mockPrisma.article.findUnique.mockResolvedValue({
      sentences: [{ textEn: "Banks run." }],
      glossary: { entries: { banks: word("bank"), run: word("run") }, model: "old-model" },
    });

    const result = await buildArticleGlossary("article-1");

    expect(mockGenerateGlossary).not.toHaveBeenCalled();
    expect(result).toMatchObject({ generated: 0, reused: 2, model: "old-model" });
  });

  it("starts over when forced", async () => {
    mockPrisma.article.findUnique.mockResolvedValue({
      sentences: [{ textEn: "Banks run." }],
      glossary: { entries: { banks: word("bank"), run: word("run") }, model: "old-model" },
    });
    mockGenerateGlossary.mockResolvedValue({ entries: {}, model: "m", inputTokens: 0, outputTokens: 0, error: new Error("quota") });

    const result = await buildArticleGlossary("article-1", { force: true });

    expect(mockGenerateGlossary).toHaveBeenCalledWith(["Banks run."], ["banks", "run"]);
    expect(result).toMatchObject({ reused: 0, missing: 2, partialError: "quota" });
  });

  it("fails for an unknown article", async () => {
    mockPrisma.article.findUnique.mockResolvedValue(null);
    await expect(buildArticleGlossary("nope")).rejects.toThrow("Không tìm thấy bài viết.");
  });
});
