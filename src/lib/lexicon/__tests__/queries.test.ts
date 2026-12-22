// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    lexeme: { findUnique: vi.fn(), findMany: vi.fn() },
    articleLemma: { findMany: vi.fn(), count: vi.fn() },
    sentence: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

import { getWordPageData } from "@/lib/lexicon/queries";

const LEXEME = {
  lemma: "rise",
  pos: "verb",
  ipa: "/raɪz/",
  cefrLevel: "B1",
  meaningVi: "tăng lên",
  definitionEn: "to go up",
  synonyms: ["increase", "climb"],
  antonyms: ["fall"],
  wordFamily: [{ word: "rising", pos: "adjective", meaningVi: "đang tăng" }],
  collocations: [{ en: "rise sharply", vi: "tăng mạnh" }],
  examples: "not an array",
  usageNoteVi: null,
  updatedAt: new Date("2026-12-01"),
};

const use = (id: string, forms: string[], entries: Record<string, unknown> = {}) => ({
  forms,
  article: { id, slug: `slug-${id}`, titleEn: `Title ${id}`, glossary: { entries } },
});

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.lexeme.findUnique.mockResolvedValue(null);
  mockPrisma.lexeme.findMany.mockResolvedValue([]);
  mockPrisma.articleLemma.findMany.mockResolvedValue([]);
  mockPrisma.articleLemma.count.mockResolvedValue(0);
  mockPrisma.sentence.findMany.mockResolvedValue([]);
});

describe("getWordPageData", () => {
  it.each(["Rise", "../etc", "take off", ""])("never queries for an impossible lemma %j", async (lemma) => {
    expect(await getWordPageData(lemma)).toBeNull();
    expect(mockPrisma.lexeme.findUnique).not.toHaveBeenCalled();
  });

  it("is null for a word the site knows nothing about", async () => {
    expect(await getWordPageData("zyzzyva")).toBeNull();
  });

  it("only looks at published articles", async () => {
    await getWordPageData("rise");
    const where = mockPrisma.articleLemma.findMany.mock.calls[0][0].where;
    expect(where.article.status).toBe("PUBLISHED");
    expect(where.article.publishedAt.lte).toBeInstanceOf(Date);
  });

  it("marks the word in sentences of articles that use it, at most two per article", async () => {
    mockPrisma.lexeme.findUnique.mockResolvedValue(LEXEME);
    mockPrisma.articleLemma.findMany
      .mockResolvedValueOnce([use("a1", ["rises", "rose"]), use("a2", ["rise"])])
      .mockResolvedValueOnce([{ lemma: "climb" }]);
    mockPrisma.articleLemma.count.mockResolvedValue(2);
    mockPrisma.lexeme.findMany.mockResolvedValue([{ lemma: "increase" }]);
    mockPrisma.sentence.findMany.mockResolvedValue([
      { articleId: "a1", textEn: "Prices rose. Rents rises too.", textVi: "Giá tăng.", orderIndex: 0 },
      { articleId: "a1", textEn: "The arose word does not count.", textVi: "x", orderIndex: 1 },
      { articleId: "a1", textEn: "Wages rose.", textVi: "Lương tăng.", orderIndex: 2 },
      { articleId: "a1", textEn: "Rose again.", textVi: "Lại tăng.", orderIndex: 3 },
      { articleId: "a2", textEn: "Sea levels rise.", textVi: "Mực nước biển dâng.", orderIndex: 0 },
    ]);

    const data = await getWordPageData("rise");

    expect(data?.sightings).toEqual([
      {
        textEn: "Prices rose. Rents rises too.",
        textVi: "Giá tăng.",
        marks: [
          [7, 11],
          [19, 24],
        ],
        articleSlug: "slug-a1",
        articleTitle: "Title a1",
      },
      expect.objectContaining({ textEn: "Wages rose.", marks: [[6, 10]] }),
      expect.objectContaining({ textEn: "Sea levels rise.", articleSlug: "slug-a2" }),
    ]);
    expect(data?.articleCount).toBe(2);
    // Synonyms link only when they have a page of their own.
    expect(data?.linkedWords.sort()).toEqual(["climb", "increase"]);
    // Bad JSON in a column becomes an empty list rather than a crash.
    expect(data?.lexeme?.examples).toEqual([]);
    expect(data?.lexeme?.collocations).toEqual([{ en: "rise sharply", vi: "tăng mạnh" }]);
  });

  it("falls back to the article glossary's meaning while there is no dictionary entry", async () => {
    mockPrisma.articleLemma.findMany.mockResolvedValue([
      use("a1", ["rose"], { rose: { lemma: "rise", pos: "verb", kind: "word", ipa: "/rəʊz/", meaningVi: "đã tăng" } }),
    ]);
    mockPrisma.articleLemma.count.mockResolvedValue(1);

    const data = await getWordPageData("rise");

    expect(data?.lexeme).toBeNull();
    expect(data?.glossaryMeaning).toEqual({ pos: "verb", ipa: "/rəʊz/", meaningVi: "đã tăng" });
    expect(data?.linkedWords).toEqual([]);
  });
});
