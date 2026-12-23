// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGemini } = vi.hoisted(() => ({ mockGemini: vi.fn() }));
vi.mock("@/lib/ai/gemini", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini")>()),
  generateGeminiJson: mockGemini,
}));

import {
  GLOSSARY_BATCH_SIZE,
  generateGlossary,
  generateLexemes,
  toGlossaryEntries,
  toLexemeDrafts,
} from "@/lib/glossary/generate";
import type { GlossaryBatch, LexemeBatch } from "@/lib/glossary/schemas";

type RawGlossary = GlossaryBatch["entries"][number];
const raw = (word: string, extra: Partial<RawGlossary> = {}): RawGlossary => ({
  word,
  lemma: word.toLowerCase(),
  pos: "noun",
  kind: "word",
  ipa: "/x/",
  meaningVi: `nghĩa của ${word}`,
  ...extra,
});

/** Answers every glossary request with an entry for each word asked about. */
function answerAllWords() {
  mockGemini.mockImplementation(async ({ contents }: { contents: string }) => {
    const words = contents.split("WORDS:\n")[1].split("\n");
    return { data: { entries: words.map((w) => raw(w)) }, model: "gemini-test", inputTokens: 10, outputTokens: 5 };
  });
}

beforeEach(() => {
  mockGemini.mockReset();
});

describe("toGlossaryEntries", () => {
  it("keeps only the words that were asked for, keyed like the reader looks them up", () => {
    const entries = toGlossaryEntries(
      {
        entries: [
          raw("Running", { lemma: "Run", pos: "Verb" }),
          raw("Vietnam’s", { lemma: "Vietnam", kind: "name", ipa: "" }),
          raw("extra"),
          raw("blank", { meaningVi: "   " }),
        ],
      },
      ["running", "vietnam's", "blank"]
    );

    expect(entries).toEqual({
      running: { lemma: "run", pos: "verb", kind: "word", ipa: "/x/", meaningVi: "nghĩa của Running" },
      "vietnam's": { lemma: "Vietnam", pos: "noun", kind: "name", ipa: null, meaningVi: "nghĩa của Vietnam’s" },
    });
  });

  it("keeps the first answer when a word comes back twice", () => {
    const entries = toGlossaryEntries({ entries: [raw("bank", { meaningVi: "ngân hàng" }), raw("bank", { meaningVi: "bờ sông" })] }, ["bank"]);
    expect(entries.bank.meaningVi).toBe("ngân hàng");
  });
});

describe("toLexemeDrafts", () => {
  const entry = (lemma: string, extra: Partial<LexemeBatch["entries"][number]> = {}): LexemeBatch["entries"][number] => ({
    lemma,
    pos: "Verb",
    ipa: "/ɪɡˈzæmpl/",
    cefrLevel: "B1",
    meaningVi: "nghĩa",
    definitionEn: "a meaning",
    synonyms: [],
    antonyms: [],
    wordFamily: [],
    collocations: [],
    examples: [],
    usageNoteVi: "",
    ...extra,
  });

  it("cleans the related words to single lower-case words that are not the lemma", () => {
    const [draft] = toLexemeDrafts(
      {
        entries: [
          entry("Increase", {
            synonyms: ["Rise", "go up", "grow", "rise", "increase", "boost", "expand", "climb", "soar", "surge"],
            antonyms: ["decrease", "fall off", "drop"],
            wordFamily: [
              { word: "increasing", pos: "Adjective", meaningVi: "đang tăng" },
              { word: "increase", pos: "noun", meaningVi: "sự tăng" },
              { word: "in creased", pos: "adj", meaningVi: "x" },
            ],
            examples: [
              { en: "Prices increased.", vi: "Giá đã tăng." },
              { en: "No translation", vi: "" },
            ],
            usageNoteVi: "",
            definitionEn: "",
          }),
        ],
      },
      ["increase"]
    );

    expect(draft.lemma).toBe("increase");
    expect(draft.pos).toBe("verb");
    expect(draft.synonyms).toEqual(["rise", "grow", "boost", "expand", "climb", "soar"]);
    expect(draft.antonyms).toEqual(["decrease", "drop"]);
    expect(draft.wordFamily).toEqual([{ word: "increasing", pos: "adjective", meaningVi: "đang tăng" }]);
    expect(draft.examples).toEqual([{ en: "Prices increased.", vi: "Giá đã tăng." }]);
    expect(draft.usageNoteVi).toBeNull();
    expect(draft.definitionEn).toBeNull();
  });

  it("drops lemmas that were not asked for, repeats and entries without a meaning", () => {
    const drafts = toLexemeDrafts(
      { entries: [entry("run"), entry("run"), entry("walk"), entry("jump", { meaningVi: "" })] },
      ["run", "jump"]
    );
    expect(drafts.map((d) => d.lemma)).toEqual(["run"]);
  });
});

describe("generateGlossary", () => {
  const keys = Array.from({ length: GLOSSARY_BATCH_SIZE + 5 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}`);

  it("asks in batches and adds up what each batch used", async () => {
    answerAllWords();
    const result = await generateGlossary(["A sentence."], keys);

    expect(mockGemini).toHaveBeenCalledTimes(2);
    expect(Object.keys(result.entries)).toHaveLength(keys.length);
    expect(result).toMatchObject({ model: "gemini-test", inputTokens: 20, outputTokens: 10 });
    expect(result.error).toBeUndefined();
  });

  it("asks once more for words the model skipped", async () => {
    answerAllWords();
    mockGemini.mockImplementationOnce(async () => ({
      data: { entries: [raw("wordb1")] },
      model: "gemini-test",
      inputTokens: 1,
      outputTokens: 1,
    }));

    const result = await generateGlossary(["A sentence."], ["worda0", "wordb1"]);

    expect(mockGemini).toHaveBeenCalledTimes(2);
    expect(mockGemini.mock.calls[1][0].contents).toMatch(/WORDS:\nworda0$/);
    expect(Object.keys(result.entries).sort()).toEqual(["worda0", "wordb1"]);
  });

  it("keeps the batches that worked when another one fails", async () => {
    answerAllWords();
    mockGemini.mockRejectedValueOnce(new Error("quota"));

    const result = await generateGlossary(["A sentence."], keys);

    expect(Object.keys(result.entries).length).toBeGreaterThan(0);
    expect(result.error?.message).toBe("quota");
  });

  it("does not start a batch that could not finish before the deadline", async () => {
    answerAllWords();
    const result = await generateGlossary(["A sentence."], keys, { deadline: Date.now() + 5_000 });
    expect(mockGemini).not.toHaveBeenCalled();
    expect(result.entries).toEqual({});
    expect(result.error).toBeUndefined();
  });

  it("fails when no batch worked", async () => {
    mockGemini.mockRejectedValue(new Error("down"));
    await expect(generateGlossary(["A sentence."], ["one", "two"])).rejects.toThrow("down");
  });
});

describe("generateLexemes", () => {
  it("tells the model which senses the site has seen", async () => {
    mockGemini.mockResolvedValue({
      data: {
        entries: [
          {
            lemma: "bank",
            pos: "noun",
            ipa: "/bæŋk/",
            cefrLevel: "A2",
            meaningVi: "ngân hàng",
            definitionEn: "a place for money",
            synonyms: [],
            antonyms: [],
            wordFamily: [],
            collocations: [],
            examples: [],
            usageNoteVi: "",
          },
        ],
      },
      model: "gemini-test",
      inputTokens: 3,
      outputTokens: 4,
    });

    const result = await generateLexemes([{ lemma: "bank", seen: [{ pos: "noun", meaningVi: "ngân hàng" }] }]);

    expect(mockGemini.mock.calls[0][0].contents).toContain("bank (seen in articles: noun: ngân hàng)");
    expect(result.drafts.map((d) => d.lemma)).toEqual(["bank"]);
  });
});
