// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  buildArticleDraft,
  buildUserPrompt,
  findWholeWord,
  normalizeWordCase,
  slugify,
  type AiArticleOutput,
} from "@/lib/ai/bilingual-article";

function vocab(overrides: Partial<AiArticleOutput["vocabulary"][number]>): AiArticleOutput["vocabulary"][number] {
  return {
    sentenceIndex: 0,
    word: "savings",
    lemma: "saving",
    ipa: "/ˈseɪvɪŋz/",
    pos: "noun",
    meaningVi: "tiền tiết kiệm",
    cefrLevel: "B1",
    exampleEn: "She keeps her savings in a bank.",
    exampleVi: "Cô ấy gửi tiền tiết kiệm ở ngân hàng.",
    ...overrides,
  };
}

function output(overrides: Partial<AiArticleOutput> = {}): AiArticleOutput {
  return {
    titleEn: "Why Waiting for Big Savings Can Cost You",
    titleVi: "Vì sao chờ có khoản tiết kiệm lớn có thể khiến bạn thiệt",
    excerptEn: "Starting small often beats waiting.",
    excerptVi: "Bắt đầu nhỏ thường tốt hơn chờ đợi.",
    cefrLevel: "B2",
    categorySlugs: ["finance", "made-up"],
    sentences: [
      { textEn: "Many young people wait for big savings before they invest.", textVi: "Nhiều người trẻ chờ có khoản tiết kiệm lớn rồi mới đầu tư.", startsParagraph: true },
      { textEn: "Experts say compound interest rewards an early start.", textVi: "Chuyên gia nói lãi kép có lợi cho người bắt đầu sớm.", startsParagraph: false },
    ],
    vocabulary: [vocab({})],
    ...overrides,
  };
}

describe("slugify", () => {
  it("strips Vietnamese diacritics and punctuation", () => {
    expect(slugify("Bún cá sữa: 1.000 bát mỗi ngày!")).toBe("bun-ca-sua-1000-bat-moi-ngay");
    expect(slugify("Đi đâu?")).toBe("di-dau");
  });
});

describe("findWholeWord", () => {
  it("skips matches inside longer words", () => {
    const text = "Start the art class.";
    expect(findWholeWord(text, "art")).toMatchObject({ startOffset: 10, endOffset: 13, slice: "art" });
  });

  it("is case-insensitive and keeps the original casing in the slice", () => {
    expect(findWholeWord("Compound interest grows.", "compound interest")?.slice).toBe("Compound interest");
  });
});

describe("normalizeWordCase", () => {
  it("lower-cases a word capitalised only because it starts a sentence", () => {
    expect(normalizeWordCase("In return", "in return")).toBe("in return");
    expect(normalizeWordCase("Savings", "saving")).toBe("savings");
  });

  it("keeps acronyms, proper lemmas and words that are already lower case", () => {
    expect(normalizeWordCase("AI", "ai")).toBe("AI");
    expect(normalizeWordCase("GDP", "gdp")).toBe("GDP");
    expect(normalizeWordCase("Tết", "Tết")).toBe("Tết");
    expect(normalizeWordCase("compound interest", "compound interest")).toBe("compound interest");
  });
});

describe("buildArticleDraft", () => {
  it("stores the Word Bank word without sentence-start capitals but highlights the exact text", () => {
    const draft = buildArticleDraft(
      output({ vocabulary: [vocab({ sentenceIndex: 0, word: "Many young people", lemma: "many young people" })] }),
      []
    );
    expect(draft.vocabulary[0].word).toBe("many young people");
    expect(draft.sentences[0].highlights[0].highlightedText).toBe("Many young people");
  });

  it("places each Word Bank entry at exact offsets in its sentence", () => {
    const draft = buildArticleDraft(output(), ["finance"]);
    const [h] = draft.sentences[0].highlights;
    expect(draft.sentences[0].textEn.slice(h.startOffset, h.endOffset)).toBe("savings");
    expect(h.vocabIndex).toBe(0);
    expect(draft.vocabulary[0]).toMatchObject({ word: "savings", normalizedLemma: "saving", cefrLevel: "B1" });
  });

  it("finds the word in another sentence when the given index is wrong", () => {
    const draft = buildArticleDraft(
      output({ vocabulary: [vocab({ sentenceIndex: 0, word: "compound interest", lemma: "compound interest" })] }),
      []
    );
    expect(draft.sentences[1].highlights).toHaveLength(1);
    expect(draft.sentences[0].highlights).toHaveLength(0);
  });

  it("drops words that are not in the text and duplicate lemmas", () => {
    const draft = buildArticleDraft(
      output({
        vocabulary: [vocab({}), vocab({ word: "Savings" }), vocab({ word: "dividend", lemma: "dividend" })],
      }),
      []
    );
    expect(draft.vocabulary).toHaveLength(1);
    expect(draft.droppedVocabulary).toEqual(["dividend"]);
  });

  it("does not overlap two highlights in one sentence", () => {
    const draft = buildArticleDraft(
      output({
        vocabulary: [
          vocab({ word: "big savings", lemma: "big savings" }),
          vocab({ word: "savings", lemma: "saving" }),
        ],
      }),
      []
    );
    expect(draft.sentences[0].highlights).toHaveLength(1);
    expect(draft.droppedVocabulary).toEqual(["savings"]);
  });

  it("keeps only known categories and computes reading time and slug", () => {
    const draft = buildArticleDraft(output(), ["finance"]);
    expect(draft.categorySlugs).toEqual(["finance"]);
    expect(draft.readingTimeMinutes).toBe(1);
    expect(draft.slugBase).toBe("why-waiting-for-big-savings-can-cost-you");
  });

  it("keeps paragraph breaks, also when the sentence that opened one is dropped", () => {
    const line = (textEn: string, startsParagraph: boolean) => ({ textEn, textVi: textEn && "x", startsParagraph });
    const draft = buildArticleDraft(
      output({ sentences: [line("A.", false), line("B.", false), line("", true), line("C.", false), line("D.", false)] }),
      []
    );
    expect(draft.sentences.map((s) => [s.textEn, s.startsParagraph])).toEqual([
      ["A.", true],
      ["B.", false],
      ["C.", true],
      ["D.", false],
    ]);
  });

  it("rejects an answer without any usable sentence", () => {
    expect(() => buildArticleDraft(output({ sentences: [{ textEn: " ", textVi: "x", startsParagraph: true }] }), [])).toThrow();
  });
});

describe("buildUserPrompt", () => {
  it("wraps the source in tags and lists categories and notes", () => {
    const prompt = buildUserPrompt({
      sourceName: "VnExpress International",
      sourceUrl: "https://e.vnexpress.net/news/x",
      sourceText: "Body text",
      targetLevel: "B1",
      editorNotes: "Focus on young savers",
      categories: [
        { slug: "finance", nameEn: "Finance" },
        { slug: "food", nameEn: "Food", description: "Món ăn" },
      ],
    });
    expect(prompt).toContain("<source_article>\nBody text\n</source_article>");
    expect(prompt).toContain("- finance (Finance)\n- food (Food): Món ăn\n");
    expect(prompt).toContain("Focus on young savers");
    expect(prompt).toMatch(/^Target level: B1/);
  });
});
