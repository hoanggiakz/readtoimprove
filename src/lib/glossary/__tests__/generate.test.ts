// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockGemini, mockMeta } = vi.hoisted(() => ({ mockGemini: vi.fn(), mockMeta: vi.fn() }));
vi.mock("@/lib/ai/gemini", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini")>()),
  generateGeminiJson: mockGemini,
}));
vi.mock("@/lib/ai/meta", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/meta")>()),
  generateMetaJson: mockMeta,
}));

import { AiGenerationError } from "@/lib/ai/gemini";
import {
  GLOSSARY_BATCH_SIZE,
  generateGlossary,
  generateLexemes,
  studyDataProvider,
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
  mockMeta.mockReset();
  // The generator tests below talk to Gemini unless a test picks Meta.
  vi.stubEnv("STUDY_DATA_AI", "gemini");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("toGlossaryEntries", () => {
  it("matches a name run however the AI spaced or capitalised it", () => {
    const entries = toGlossaryEntries(
      { entries: [raw(" To  Lam ", { lemma: "To Lam", kind: "name", pos: "proper noun" })] },
      ["to lam"]
    );
    expect(entries["to lam"]).toMatchObject({ lemma: "To Lam", kind: "name" });
  });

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

describe("studyDataProvider", () => {
  it("follows STUDY_DATA_AI when it names a provider", () => {
    vi.stubEnv("MODEL_API_KEY", "");
    vi.stubEnv("STUDY_DATA_AI", "Meta");
    expect(studyDataProvider()).toBe("meta");
    vi.stubEnv("MODEL_API_KEY", "test-key");
    vi.stubEnv("STUDY_DATA_AI", "gemini");
    expect(studyDataProvider()).toBe("gemini");
  });

  it("accepts the job queue", () => {
    vi.stubEnv("STUDY_DATA_AI", " Queue ");
    expect(studyDataProvider()).toBe("queue");
  });

  it("in queue mode, still answers an admin's direct request with Meta, or Gemini without a Meta key", async () => {
    vi.stubEnv("STUDY_DATA_AI", "queue");
    vi.stubEnv("MODEL_API_KEY", "test-key");
    mockMeta.mockResolvedValue({ data: { entries: [raw("solar")] }, model: "muse-test", inputTokens: 1, outputTokens: 1 });
    await generateGlossary(["Solar power grows."], ["solar"]);
    expect(mockMeta).toHaveBeenCalledTimes(1);
    expect(mockGemini).not.toHaveBeenCalled();

    vi.stubEnv("MODEL_API_KEY", "");
    answerAllWords();
    await generateGlossary(["Solar power grows."], ["solar"]);
    expect(mockGemini).toHaveBeenCalledTimes(1);
    expect(mockMeta).toHaveBeenCalledTimes(1);
  });

  it("picks Meta when unset and a Meta key is there, Gemini otherwise", () => {
    vi.stubEnv("STUDY_DATA_AI", "");
    vi.stubEnv("MODEL_API_KEY", "test-key");
    expect(studyDataProvider()).toBe("meta");
    vi.stubEnv("MODEL_API_KEY", "");
    expect(studyDataProvider()).toBe("gemini");
  });
});

describe("study data with Meta", () => {
  const answer = { data: { entries: [raw("solar")] }, model: "muse-test", inputTokens: 7, outputTokens: 3 };

  beforeEach(() => {
    vi.stubEnv("STUDY_DATA_AI", "meta");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
  });

  it("sends the request to Meta and not to Gemini", async () => {
    vi.stubEnv("META_STUDY_MODEL", "muse-spark-1.3");
    mockMeta.mockResolvedValue(answer);

    const result = await generateGlossary(["Solar power grows."], ["solar"]);

    expect(result.entries.solar.meaningVi).toBe("nghĩa của solar");
    expect(result).toMatchObject({ model: "muse-test", inputTokens: 7, outputTokens: 3 });
    expect(mockGemini).not.toHaveBeenCalled();
    const request = mockMeta.mock.calls[0][0];
    expect(request).toMatchObject({ model: "muse-spark-1.3", schemaName: "glossary_batch", reasoningEffort: "low" });
    expect(request.user).toContain("WORDS:\nsolar");
  });

  it("lets Gemini answer when Meta is overloaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockMeta.mockRejectedValue(new AiGenerationError("Meta quá tải", "unavailable"));
    mockGemini.mockResolvedValue({ ...answer, model: "gemini-test" });

    const result = await generateGlossary(["Solar power grows."], ["solar"]);

    expect(result.model).toBe("gemini-test");
    expect(mockGemini).toHaveBeenCalledTimes(1);
    expect(mockGemini.mock.calls[0][0].totalTimeoutMs).toBeLessThanOrEqual(110_000);
    warn.mockRestore();
  });

  it("does not hide a wrong Meta key or used-up credit behind Gemini", async () => {
    mockMeta.mockRejectedValue(new AiGenerationError("402", "config"));

    await expect(generateGlossary(["Solar power grows."], ["solar"])).rejects.toMatchObject({ kind: "config" });
    expect(mockGemini).not.toHaveBeenCalled();
  });

  it("does not fall back when Gemini has no key", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    mockMeta.mockRejectedValue(new AiGenerationError("429", "quota"));

    await expect(generateGlossary(["Solar power grows."], ["solar"])).rejects.toMatchObject({ kind: "quota" });
    expect(mockGemini).not.toHaveBeenCalled();
  });

  it("reports Meta's error when Gemini fails too", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockMeta.mockRejectedValue(new AiGenerationError("Meta quá tải", "unavailable"));
    mockGemini.mockRejectedValue(new AiGenerationError("Gemini hết hạn mức", "quota"));

    await expect(generateLexemes([{ lemma: "solar", seen: [] }])).rejects.toMatchObject({ kind: "unavailable" });
    warn.mockRestore();
  });
});
