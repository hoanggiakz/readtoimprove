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

import { buildArticleGlossary, hashSentences, lemmaForms, PARTIAL_HASH_PREFIX, saveGlossaryEntries } from "@/lib/glossary/service";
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

    expect(mockGenerateGlossary).toHaveBeenCalledWith(["Banks run.", "The bank runs."], ["the", "bank", "runs"], {
      deadline: undefined,
    });
    expect(result).toMatchObject({ words: 5, reused: 2, generated: 3, missing: 0, lemmas: 2, model: "gemini-test" });

    const saved = mockPrisma.articleGlossary.upsert.mock.calls[0][0] as { update: { entries: Record<string, unknown>; sourceHash: string } };
    // A word no longer in the article is dropped.
    expect(Object.keys(saved.update.entries).sort()).toEqual(["bank", "banks", "run", "runs", "the"]);
    // Complete: the plain hash, so the background job leaves it alone.
    expect(saved.update.sourceHash).toBe(hashSentences(["Banks run.", "The bank runs."]));
    expect(mockPrisma.articleLemma.deleteMany).toHaveBeenCalledWith({ where: { articleId: "article-1" } });
    expect(mockPrisma.articleLemma.createMany.mock.calls[0][0]).toEqual({
      data: [
        { articleId: "article-1", lemma: "bank", forms: ["banks", "bank"], count: 2 },
        { articleId: "article-1", lemma: "run", forms: ["run", "runs"], count: 2 },
      ],
    });
    // "Banks run. The bank runs." has five words.
    expect((saved.update as { wordCount?: number }).wordCount).toBe(5);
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

    const deadline = Date.now() + 60_000;
    const result = await buildArticleGlossary("article-1", { force: true, deadline });

    expect(mockGenerateGlossary).toHaveBeenCalledWith(["Banks run."], ["banks", "run"], { deadline });
    expect(result).toMatchObject({ reused: 0, missing: 2, partialError: "quota", partialErrorKind: "unavailable" });
    // Unfinished: marked so the background job asks for the missing words later.
    const saved = mockPrisma.articleGlossary.upsert.mock.calls[0][0] as { update: { sourceHash: string } };
    expect(saved.update.sourceHash).toBe(PARTIAL_HASH_PREFIX + hashSentences(["Banks run."]));
  });

  it("fails for an unknown article", async () => {
    mockPrisma.article.findUnique.mockResolvedValue(null);
    await expect(buildArticleGlossary("nope")).rejects.toThrow("Không tìm thấy bài viết.");
  });
});

describe("hashSentences", () => {
  it("changes with the way keys are found, so old glossaries are checked again", async () => {
    const { createHash } = await import("node:crypto");
    const plain = createHash("sha256").update("Banks run.").digest("hex").slice(0, 32);
    expect(hashSentences(["Banks run."])).not.toBe(plain);
    expect(hashSentences(["Banks run."])).toBe(
      createHash("sha256").update("v4\nBanks run.").digest("hex").slice(0, 32)
    );
  });
});

describe("saveGlossaryEntries", () => {
  const sentences = [{ textEn: "Banks run." }];

  it("adds a worker's entries for words the article still has, keeping the meanings it already has", async () => {
    mockPrisma.article.findUnique.mockResolvedValue({
      sentences,
      glossary: { entries: { banks: word("bank", "các ngân hàng") }, model: "old-model" },
    });

    const result = await saveGlossaryEntries(
      "article-1",
      { banks: word("bank", "bờ sông"), run: word("run"), gone: word("go") },
      "queue:muse"
    );

    expect(result).toEqual({ words: 2, added: 1, missing: 0, lemmas: 2 });
    const { create } = mockPrisma.articleGlossary.upsert.mock.calls[0][0] as {
      create: { entries: Record<string, GlossaryEntry>; sourceHash: string; model: string };
    };
    expect(create.entries.banks.meaningVi).toBe("các ngân hàng");
    expect(Object.keys(create.entries).sort()).toEqual(["banks", "run"]);
    expect(create.sourceHash).toBe(hashSentences(["Banks run."]));
    expect(create.model).toBe("queue:muse");
  });

  it("keeps the glossary marked unfinished while words are missing", async () => {
    mockPrisma.article.findUnique.mockResolvedValue({ sentences, glossary: null });

    const result = await saveGlossaryEntries("article-1", { run: word("run") }, "queue:muse");

    expect(result).toMatchObject({ added: 1, missing: 1 });
    const { create } = mockPrisma.articleGlossary.upsert.mock.calls[0][0] as { create: { sourceHash: string } };
    expect(create.sourceHash.startsWith(PARTIAL_HASH_PREFIX)).toBe(true);
  });

  it("saves nothing for an article that is gone", async () => {
    mockPrisma.article.findUnique.mockResolvedValue(null);
    expect(await saveGlossaryEntries("article-1", { run: word("run") }, "queue:muse")).toBeNull();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });
});

describe("glossaries made by an older version", () => {
  const sentences = [{ textEn: "Leader To Lam went to Hanoi." }];
  const text = ["Leader To Lam went to Hanoi."];
  const name = (meaningVi: string): GlossaryEntry => ({ lemma: "To", pos: "proper noun", kind: "name", ipa: null, meaningVi });
  const entries = { to: name("Tô (trong tên Tô Lâm)"), lam: name("Lâm"), went: word("go"), hanoi: name("Hà Nội"), "to lam": name("Tô Lâm") };
  const asked = async (sourceHash: string) => {
    mockPrisma.article.findUnique.mockResolvedValue({ sentences, glossary: { entries, model: "m", sourceHash } });
    mockGenerateGlossary.mockResolvedValue({ entries: {}, model: "m", inputTokens: 0, outputTokens: 0 });
    await buildArticleGlossary("article-1");
    return (mockGenerateGlossary.mock.calls.at(-1)?.[1] ?? []) as string[];
  };

  it("asks again for the words of names, even when the old glossary already has name runs", async () => {
    const words = await asked("an-older-version-hash");
    expect(words).toEqual(expect.arrayContaining(["leader", "to", "lam", "leader to lam"]));
    expect(words).not.toContain("went");
    expect(words).not.toContain("hanoi");
    expect(words).not.toContain("to lam");
  });

  it("asks again for them when version 2 saved the glossary", async () => {
    const words = await asked(hashSentences(text, 2));
    expect(words).toEqual(expect.arrayContaining(["to", "lam"]));
  });

  it("keeps them once this version, or version 3, saved the glossary, finished or not", async () => {
    for (const hash of [
      hashSentences(text),
      PARTIAL_HASH_PREFIX + hashSentences(text),
      hashSentences(text, 3),
      PARTIAL_HASH_PREFIX + hashSentences(text, 3),
    ]) {
      mockGenerateGlossary.mockClear();
      const words = await asked(hash);
      expect(words).not.toContain("to");
      expect(words).not.toContain("lam");
    }
  });
});
