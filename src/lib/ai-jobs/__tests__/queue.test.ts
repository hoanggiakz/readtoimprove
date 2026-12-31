// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, mockService, mockLesson, mockQuiz, mockRevalidate, mockSaveArticle, mockAudit, lock } = vi.hoisted(() => {
  const lock = { locked: true, claimed: [] as unknown[] };
  const mockPrisma = {
    aiJob: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      count: vi.fn(async () => 0),
      create: vi.fn(async () => ({})),
      createMany: vi.fn(async () => ({ count: 0 })),
      findUnique: vi.fn(),
      update: vi.fn(async () => ({})),
      groupBy: vi.fn(async () => []),
    },
    category: { findMany: vi.fn(async () => [{ id: "cat1", slug: "economy", nameEn: "Economy", nameVi: "Kinh tế" }]) },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) =>
      strings.join("?").includes("pg_try_advisory_xact_lock") ? [{ locked: lock.locked }] : lock.claimed
    ),
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(mockPrisma)),
  };
  return {
    lock,
    mockPrisma,
    mockService: {
      findArticlesNeedingGlossary: vi.fn(async () => [] as string[]),
      loadGlossarySource: vi.fn(),
      missingLexemeLemmas: vi.fn(async () => [] as string[]),
      saveGlossaryEntries: vi.fn(),
      saveLexemeDrafts: vi.fn(async (drafts: unknown[]) => drafts.length),
      seenSenses: vi.fn(async () => new Map()),
    },
    mockLesson: {
      findArticlesNeedingLesson: vi.fn(async () => [] as string[]),
      lessonJobInput: vi.fn(async () => null as string | null),
      saveLesson: vi.fn(),
    },
    mockQuiz: {
      findArticlesNeedingQuiz: vi.fn(async () => [] as string[]),
      quizJobInput: vi.fn(async () => null as string | null),
      saveQuiz: vi.fn(),
    },
    mockRevalidate: vi.fn(),
    mockSaveArticle: vi.fn(),
    mockAudit: vi.fn(async () => undefined),
  };
});
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/glossary/service", () => mockService);
vi.mock("@/lib/lesson/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/lesson/service")>()),
  ...mockLesson,
}));
vi.mock("@/lib/quiz/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quiz/service")>()),
  ...mockQuiz,
}));
vi.mock("@/lib/public-cache", () => ({ revalidatePublicContent: mockRevalidate }));
vi.mock("@/lib/security", () => ({ logAudit: mockAudit }));
vi.mock("@/lib/ai/save-article", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/save-article")>()),
  saveArticleDraft: mockSaveArticle,
}));

import { GLOSSARY_SYSTEM, LEXEME_BATCH_SIZE } from "@/lib/glossary/generate";
import { SYSTEM_PROMPT } from "@/lib/ai/bilingual-article";
import { SaveAbortedError } from "@/lib/ai/save-article";
import { LESSON_SYSTEM, LESSON_VERSION } from "@/lib/lesson/plan";
import { LessonSaveAborted } from "@/lib/lesson/service";
import { QUIZ_SYSTEM, QUIZ_VERSION } from "@/lib/quiz/plan";
import { QuizSaveAborted } from "@/lib/quiz/service";
import {
  MAX_ATTEMPTS,
  articleQueueStatus,
  claimJobs,
  enqueueGlossaryJob,
  enqueueLessonJob,
  enqueueLexemeJobs,
  enqueueQuizJob,
  failJob,
  queueStats,
  submitResult,
  workerModelLabel,
} from "@/lib/ai-jobs/queue";

const TOKEN = "0f8e2a4c-1b3d-4e5f-8a9b-0c1d2e3f4a5b";
const later = () => new Date(Date.now() + 10 * 60_000);

const glossaryRow = {
  id: "job0000000001",
  kind: "GLOSSARY",
  payload: { articleId: "article0001", words: ["solar", "grows"], input: "ARTICLE:\n1. Solar grows.\n\nWORDS:\nsolar\ngrows" },
  leaseToken: TOKEN,
  leaseUntil: later(),
  attempts: 1,
};
const lexemeRow = {
  id: "job0000000002",
  kind: "LEXEME",
  payload: { lemmas: ["grow"], input: "LEMMAS:\ngrow" },
  leaseToken: TOKEN,
  leaseUntil: later(),
  attempts: 1,
};
const articleRow = {
  id: "job0000000003",
  kind: "ARTICLE",
  payload: {
    adminId: "admin-1",
    request: { sourceName: "Vietnamnet", sourceUrl: "https://vietnamnet.vn/en/credit.html", targetLevel: "B2" },
    input: "Target level: B2\n<source_article>\nCredit grew 15.5%.\n</source_article>",
  },
  leaseToken: TOKEN,
  leaseUntil: later(),
  attempts: 1,
};
const held = (row: typeof glossaryRow | typeof lexemeRow | typeof articleRow, extra = {}) => ({
  ...row,
  status: "CLAIMED",
  ...extra,
});

const glossaryAnswer = (words: string[]) => ({
  entries: words.map((word) => ({ word, lemma: word, pos: "noun", kind: "word", ipa: "/x/", meaningVi: `nghĩa ${word}` })),
});
const lexemeAnswer = (lemma: string) => ({
  entries: [
    {
      lemma,
      pos: "verb",
      ipa: "/ɡrəʊ/",
      cefrLevel: "A2",
      meaningVi: "lớn lên; tăng",
      definitionEn: "to become bigger",
      synonyms: ["increase"],
      antonyms: ["shrink"],
      wordFamily: [],
      collocations: [],
      examples: [{ en: "Plants grow.", vi: "Cây lớn lên." }],
      usageNoteVi: "",
    },
  ],
});

beforeEach(() => {
  vi.clearAllMocks();
  lock.locked = true;
  lock.claimed = [];
});

describe("claimJobs", () => {
  it("gives expired claims back, then fails for good the ones that used every attempt", async () => {
    await claimJobs({ limit: 3 });

    const [final, retry] = mockPrisma.aiJob.updateMany.mock.calls.map((c) => (c as unknown[])[0]) as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }[];
    expect(final.where).toMatchObject({ status: "CLAIMED", attempts: { gte: MAX_ATTEMPTS } });
    expect(final.data).toMatchObject({ status: "FAILED", leaseToken: null });
    expect(retry.where).toMatchObject({ status: "CLAIMED" });
    expect(retry.data).toMatchObject({ status: "PENDING", leaseToken: null });
  });

  it("makes one glossary job per article with only the words it still misses", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValue(["article0001"]);
    mockService.loadGlossarySource.mockResolvedValue({
      sentences: ["Solar power grows."],
      keys: ["solar", "power", "grows"],
      entries: { power: { lemma: "power", pos: "noun", kind: "word", ipa: null, meaningVi: "năng lượng" } },
      model: "muse",
    });

    await claimJobs({ limit: 2, kinds: ["glossary"] });

    expect(mockService.findArticlesNeedingGlossary).toHaveBeenCalledWith(2, { skipQueued: true });
    expect(mockService.missingLexemeLemmas).not.toHaveBeenCalled();
    const { data } = (mockPrisma.aiJob.create.mock.calls[0] as unknown[])[0] as { data: Record<string, unknown> };
    expect(data).toMatchObject({ kind: "GLOSSARY", subjects: ["article0001"] });
    expect(data.payload).toMatchObject({ articleId: "article0001", words: ["solar", "grows"] });
    expect((data.payload as { input: string }).input).toBe("ARTICLE:\n1. Solar power grows.\n\nWORDS:\nsolar\ngrows");
  });

  it("brings a glossary up to date without a job when the edited text has no new word", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValue(["article0001"]);
    mockService.loadGlossarySource.mockResolvedValue({ sentences: ["Hi."], keys: ["hi"], entries: { hi: {} }, model: "muse" });

    await claimJobs({ limit: 1, kinds: ["glossary"] });

    expect(mockPrisma.aiJob.create).not.toHaveBeenCalled();
    expect(mockService.saveGlossaryEntries).toHaveBeenCalledWith("article0001", {}, "muse");
  });

  it("makes dictionary jobs of LEXEME_BATCH_SIZE lemmas", async () => {
    const lemmas = Array.from({ length: LEXEME_BATCH_SIZE + 2 }, (_, i) => `word${String.fromCharCode(97 + i)}`);
    mockService.missingLexemeLemmas.mockResolvedValue(lemmas);
    mockService.seenSenses.mockResolvedValue(new Map([["worda", [{ pos: "noun", meaningVi: "từ" }]]]));

    await claimJobs({ limit: 2, kinds: ["lexeme"] });

    expect(mockService.missingLexemeLemmas).toHaveBeenCalledWith(null, 2 * LEXEME_BATCH_SIZE, { skipQueued: true });
    const created = mockPrisma.aiJob.create.mock.calls.map((c) => ((c as unknown[])[0] as { data: { subjects: string[]; payload: { input: string } } }).data);
    expect(created.map((d) => d.subjects.length)).toEqual([LEXEME_BATCH_SIZE, 2]);
    expect(created[0].payload.input).toContain("worda (seen in articles: noun: từ)");
  });

  it("does not add jobs while enough are waiting", async () => {
    mockPrisma.aiJob.count.mockResolvedValue(5);
    await claimJobs({ limit: 3 });
    expect(mockService.findArticlesNeedingGlossary).not.toHaveBeenCalled();
    expect(mockService.missingLexemeLemmas).not.toHaveBeenCalled();
  });

  it("leaves filling the queue to a claim that is already doing it", async () => {
    lock.locked = false;
    mockService.findArticlesNeedingGlossary.mockResolvedValue(["article0001"]);
    await claimJobs({ limit: 3 });
    expect(mockService.findArticlesNeedingGlossary).not.toHaveBeenCalled();
  });

  it("hands out claimed jobs with the prompt, the schema and where to answer, glossaries first", async () => {
    lock.claimed = [lexemeRow, glossaryRow];

    const jobs = await claimJobs({ limit: 50 });

    expect(jobs.map((j) => j.kind)).toEqual(["glossary", "lexeme"]);
    expect(jobs[0]).toMatchObject({
      id: glossaryRow.id,
      leaseToken: TOKEN,
      instructions: GLOSSARY_SYSTEM,
      input: glossaryRow.payload.input,
      schemaName: "glossary_batch",
      expected: ["solar", "grows"],
      resultPath: `/api/ai-jobs/${glossaryRow.id}/result`,
      failPath: `/api/ai-jobs/${glossaryRow.id}/fail`,
    });
    expect(jobs[0].responseSchema).toMatchObject({ type: "object" });
    expect(jobs[1].expected).toEqual(["grow"]);
    // A claim never takes more than MAX_CLAIM jobs.
    const claimSql = mockPrisma.$queryRaw.mock.calls.find((c) => (c[0] as unknown as string[]).join("?").includes("SKIP LOCKED"))!;
    expect(claimSql).toContain(10);
  });
});

describe("submitResult", () => {
  it("refuses an answer from a worker that no longer holds the job", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValueOnce(null);
    expect(await submitResult({ id: "x", leaseToken: TOKEN, output: {} })).toEqual({ status: "not_found" });

    for (const job of [
      held(glossaryRow, { leaseToken: "another-token" }),
      held(glossaryRow, { leaseUntil: new Date(Date.now() - 1000) }),
      held(glossaryRow, { status: "DONE" }),
    ]) {
      mockPrisma.aiJob.findUnique.mockResolvedValueOnce(job);
      expect(await submitResult({ id: job.id, leaseToken: TOKEN, output: glossaryAnswer(["solar"]) })).toEqual({
        status: "lease_lost",
      });
    }
    expect(mockService.saveGlossaryEntries).not.toHaveBeenCalled();
  });

  it("lists what is wrong with an answer that breaks the schema, and keeps the job held", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow));

    const outcome = await submitResult({ id: glossaryRow.id, leaseToken: TOKEN, output: { entries: [{ word: "solar" }] } });

    expect(outcome.status).toBe("invalid");
    expect(outcome.status === "invalid" && outcome.issues[0].path).toMatch(/^output\.entries\.0\./);
    expect(mockPrisma.aiJob.updateMany).not.toHaveBeenCalled();
  });

  it("refuses an answer with nothing that was asked for", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow));
    const outcome = await submitResult({ id: glossaryRow.id, leaseToken: TOKEN, output: glossaryAnswer(["moon"]) });
    expect(outcome).toMatchObject({ status: "invalid" });
    expect(mockService.saveGlossaryEntries).not.toHaveBeenCalled();
  });

  it("saves glossary entries for the words asked, closes the job and refreshes the public pages", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow));
    mockService.saveGlossaryEntries.mockResolvedValue({ words: 2, added: 1, missing: 1, lemmas: 1 });

    const outcome = await submitResult({
      id: glossaryRow.id,
      leaseToken: TOKEN,
      model: "Muse Spark <script>",
      output: glossaryAnswer(["Solar", "extra"]),
    });

    expect(outcome).toEqual({ status: "done", saved: 1, missing: ["grows"], discarded: false });
    const [articleId, entries, label] = mockService.saveGlossaryEntries.mock.calls[0];
    expect(articleId).toBe("article0001");
    expect(Object.keys(entries)).toEqual(["solar"]);
    expect(label).toBe("queue:Muse Spark script");
    expect(mockPrisma.aiJob.updateMany).toHaveBeenCalledWith({
      where: { id: glossaryRow.id, leaseToken: TOKEN, status: "CLAIMED" },
      data: expect.objectContaining({ status: "DONE", leaseToken: null, model: "queue:Muse Spark script", error: null }),
    });
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("closes the job of an article deleted in the meantime without saving", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow));
    mockService.saveGlossaryEntries.mockResolvedValue(null);

    const outcome = await submitResult({ id: glossaryRow.id, leaseToken: TOKEN, output: glossaryAnswer(["solar", "grows"]) });

    expect(outcome).toMatchObject({ status: "done", saved: 0, discarded: true });
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it("saves dictionary entries through the same checks as Meta's and Gemini's", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(lexemeRow));

    const outcome = await submitResult({ id: lexemeRow.id, leaseToken: TOKEN, model: "muse-spark", output: lexemeAnswer("Grow") });

    expect(outcome).toEqual({ status: "done", saved: 1, missing: [], discarded: false });
    const [drafts, label] = mockService.saveLexemeDrafts.mock.calls[0] as unknown as [{ lemma: string }[], string];
    expect(drafts.map((d) => d.lemma)).toEqual(["grow"]);
    expect(label).toBe("queue:muse-spark");
  });
});

describe("article jobs", () => {
  const article = {
    titleEn: "Credit Growth Reaches 15.5%",
    titleVi: "Tăng trưởng tín dụng đạt 15,5%",
    excerptEn: "Bank lending keeps rising.",
    excerptVi: "Cho vay ngân hàng tiếp tục tăng.",
    cefrLevel: "B2",
    categorySlugs: ["economy", "unknown"],
    sentences: [
      { textEn: "Credit growth reached 15.5 percent.", textVi: "Tăng trưởng tín dụng đạt 15,5%.", startsParagraph: true },
    ],
    vocabulary: [
      {
        sentenceIndex: 0,
        word: "growth",
        lemma: "growth",
        ipa: "/ɡroʊθ/",
        pos: "noun",
        meaningVi: "sự tăng trưởng",
        cefrLevel: "B1",
        exampleEn: "Growth slowed.",
        exampleVi: "Tăng trưởng chậm lại.",
      },
    ],
  };

  it("are handed out first, with Gemini's article prompt and nothing to list in expected, and never made by the queue", async () => {
    lock.claimed = [glossaryRow, articleRow];

    const jobs = await claimJobs({ limit: 3 });

    expect(jobs.map((j) => j.kind)).toEqual(["article", "glossary"]);
    expect(jobs[0]).toMatchObject({ instructions: SYSTEM_PROMPT, schemaName: "ai_article", expected: [], input: articleRow.payload.input });
    expect(jobs[0].responseSchema).toMatchObject({ type: "object" });

    vi.clearAllMocks();
    await claimJobs({ limit: 3, kinds: ["article"] });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("saves a valid article as a draft, closing the job in the same transaction", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(articleRow));
    mockSaveArticle.mockResolvedValue({ id: "art1", slug: "credit-growth", chosenCategories: [] });

    const outcome = await submitResult({ id: articleRow.id, leaseToken: TOKEN, model: "muse-spark", output: article });

    expect(outcome).toEqual({ status: "done", saved: 1, missing: [], discarded: false, articleId: "art1" });
    const { draft, source, beforeCreate } = mockSaveArticle.mock.calls[0][0];
    expect(draft.categorySlugs).toEqual(["economy"]);
    expect(draft.sentences[0].highlights).toHaveLength(1);
    expect(source).toMatchObject({ sourceUrl: "https://vietnamnet.vn/en/credit.html", targetLevel: "B2" });

    const tx = { aiJob: { updateMany: vi.fn(async () => ({ count: 1 })) } };
    await beforeCreate(tx);
    expect(tx.aiJob.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: articleRow.id, leaseToken: TOKEN, status: "CLAIMED" }),
      data: expect.objectContaining({ status: "DONE", model: "queue:muse-spark" }),
    });
    tx.aiJob.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(beforeCreate(tx)).rejects.toBeInstanceOf(SaveAbortedError);

    expect(mockPrisma.aiJob.update).toHaveBeenCalledWith({
      where: { id: articleRow.id },
      data: { payload: expect.objectContaining({ result: { articleId: "art1", slug: "credit-growth" } }) },
    });
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "admin-1", action: "ARTICLE_AI_GENERATED", entityId: "art1" })
    );
  });

  it("lists what is wrong with an article that breaks the schema, or has no sentence", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(articleRow));

    const broken = await submitResult({ id: articleRow.id, leaseToken: TOKEN, output: { ...article, cefrLevel: "A1" } });
    expect(broken).toMatchObject({ status: "invalid", issues: [{ path: "output.cefrLevel" }] });

    const empty = await submitResult({ id: articleRow.id, leaseToken: TOKEN, output: { ...article, sentences: [] } });
    expect(empty).toMatchObject({ status: "invalid", issues: [{ path: "output.sentences" }] });
    expect(mockSaveArticle).not.toHaveBeenCalled();
  });

  it("makes no second draft when the claim was lost while saving", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(articleRow));
    mockSaveArticle.mockRejectedValue(new SaveAbortedError("lost"));

    expect(await submitResult({ id: articleRow.id, leaseToken: TOKEN, output: article })).toEqual({ status: "lease_lost" });
    expect(mockAudit).not.toHaveBeenCalled();
  });
});

describe("failJob", () => {
  it("puts the job back in the queue while it has attempts left", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow, { attempts: 1 }));
    expect(await failJob({ id: glossaryRow.id, leaseToken: TOKEN, reason: "timeout" })).toEqual({
      status: "released",
      willRetry: true,
    });
    expect(mockPrisma.aiJob.updateMany).toHaveBeenCalledWith({
      where: { id: glossaryRow.id, leaseToken: TOKEN, status: "CLAIMED" },
      data: expect.objectContaining({ status: "PENDING", error: "timeout" }),
    });
  });

  it("fails the job for good after the last attempt", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow, { attempts: MAX_ATTEMPTS }));
    expect(await failJob({ id: glossaryRow.id, leaseToken: TOKEN })).toEqual({ status: "released", willRetry: false });
    expect(mockPrisma.aiJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "FAILED" }) })
    );
  });

  it("does nothing for a worker that lost the claim", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow, { leaseToken: "other" }));
    expect(await failJob({ id: glossaryRow.id, leaseToken: TOKEN })).toEqual({ status: "lease_lost" });
    expect(mockPrisma.aiJob.updateMany).not.toHaveBeenCalled();
  });
});

describe("workerModelLabel", () => {
  it("keeps a short plain name, marked as coming through the queue", () => {
    expect(workerModelLabel("muse-spark-1.0")).toBe("queue:muse-spark-1.0");
    expect(workerModelLabel(undefined)).toBe("queue:worker");
    expect(workerModelLabel("x".repeat(100))).toHaveLength("queue:".length + 60);
  });
});

describe("admin requests", () => {
  beforeEach(() => {
    // Drop answers queued with mockResolvedValueOnce by earlier tests and not used.
    mockPrisma.aiJob.count.mockReset().mockResolvedValue(0);
    mockService.missingLexemeLemmas.mockReset().mockResolvedValue([]);
    mockService.loadGlossarySource.mockReset();
    mockService.saveGlossaryEntries.mockReset();
  });

  const keys = Array.from({ length: 100 }, (_, i) => `word${i}`);
  const source = (entries: Record<string, unknown> = {}) => ({ sentences: ["Words."], keys, entries, model: "muse" });
  const created = () => mockPrisma.aiJob.create.mock.calls.map((c) => (c as unknown as [{ data: { payload: Record<string, unknown> } }])[0].data);

  it("queues the first batch of missing words of an article, published or not, under the queue lock", async () => {
    mockService.loadGlossarySource.mockResolvedValue(source({ word0: {} }));

    expect(await enqueueGlossaryJob("article0001")).toEqual({ status: "queued", words: 99 });

    const [job] = created();
    expect(job).toMatchObject({ kind: "GLOSSARY", subjects: ["article0001"] });
    expect(job.payload.words).toEqual(keys.slice(1, 81));
    expect(job.payload.replace).toBeUndefined();
    expect(mockService.findArticlesNeedingGlossary).not.toHaveBeenCalled();
    const sql = (mockPrisma.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray])[0].join("?");
    expect(sql).toContain("pg_advisory_xact_lock");
  });

  it("does not queue a second glossary job while one is open", async () => {
    mockService.loadGlossarySource.mockResolvedValue(source());
    mockPrisma.aiJob.count.mockResolvedValueOnce(1);
    expect(await enqueueGlossaryJob("article0001")).toEqual({ status: "already_queued" });
    expect(mockPrisma.aiJob.create).not.toHaveBeenCalled();
  });

  it("brings a glossary with nothing missing up to date without a job", async () => {
    const full = Object.fromEntries(keys.map((k) => [k, {}]));
    mockService.loadGlossarySource.mockResolvedValue(source(full));
    expect(await enqueueGlossaryJob("article0001")).toEqual({ status: "up_to_date" });
    expect(mockService.saveGlossaryEntries).toHaveBeenCalledWith("article0001", {}, "muse");
    expect(mockPrisma.aiJob.create).not.toHaveBeenCalled();
  });

  it("asks every word again with force, a batch at a time, replacing the old meanings", async () => {
    const full = Object.fromEntries(keys.map((k) => [k, {}]));
    mockService.loadGlossarySource.mockResolvedValue(source(full));

    expect(await enqueueGlossaryJob("article0001", { force: true })).toEqual({ status: "queued", words: 100 });
    const [job] = created();
    expect(job.payload).toMatchObject({ words: keys.slice(0, 80), replace: true, redoLater: keys.slice(80) });
  });

  it("answers not_found for an article that is gone", async () => {
    mockService.loadGlossarySource.mockResolvedValue(null);
    expect(await enqueueGlossaryJob("nope")).toEqual({ status: "not_found" });
  });

  it("after a rewrite batch, saves with replace and queues the rest of the rewrite", async () => {
    const row = { ...glossaryRow, payload: { ...glossaryRow.payload, replace: true, redoLater: ["word90", "gone"] } };
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(row));
    mockService.saveGlossaryEntries.mockResolvedValue({ words: 2, added: 2, missing: 0, lemmas: 1 });
    mockService.loadGlossarySource.mockResolvedValue(source(Object.fromEntries(keys.map((k) => [k, {}]))));

    await submitResult({ id: row.id, leaseToken: TOKEN, output: glossaryAnswer(["solar", "grows"]) });

    expect(mockService.saveGlossaryEntries.mock.calls[0][3]).toEqual({ replace: true });
    // Words the text no longer has are left out.
    expect(created()[0].payload).toMatchObject({ words: ["word90"], replace: true });
    expect(created()[0].payload.redoLater).toBeUndefined();
  });

  it("after a batch that saved something, queues the next missing words of the article", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow));
    mockService.saveGlossaryEntries.mockResolvedValue({ words: 2, added: 2, missing: 0, lemmas: 1 });
    mockService.loadGlossarySource.mockResolvedValue(source({ word0: {} }));

    await submitResult({ id: glossaryRow.id, leaseToken: TOKEN, output: glossaryAnswer(["solar", "grows"]) });

    expect(created()[0].payload.words).toEqual(keys.slice(1, 81));
  });

  it("queues nothing more after a batch that saved nothing, so a skipped word cannot loop", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue(held(glossaryRow));
    mockService.saveGlossaryEntries.mockResolvedValue({ words: 2, added: 0, missing: 0, lemmas: 1 });
    mockService.loadGlossarySource.mockResolvedValue(source());

    await submitResult({ id: glossaryRow.id, leaseToken: TOKEN, output: glossaryAnswer(["solar"]) });

    expect(mockPrisma.aiJob.create).not.toHaveBeenCalled();
  });

  it("queues dictionary jobs for the article's missing lemmas that are not queued yet", async () => {
    const lemmas = Array.from({ length: LEXEME_BATCH_SIZE + 1 }, (_, i) => `lemma${i}`);
    mockService.missingLexemeLemmas.mockResolvedValueOnce(lemmas);

    expect(await enqueueLexemeJobs("article0001")).toEqual({ lemmas: lemmas.length, jobs: 2 });
    expect(mockService.missingLexemeLemmas).toHaveBeenCalledWith("article0001", 600, { skipQueued: true });
    const { data } = (mockPrisma.aiJob.createMany.mock.calls[0] as unknown as [{ data: { subjects: string[] }[] }])[0];
    expect(data.map((d) => d.subjects.length)).toEqual([LEXEME_BATCH_SIZE, 1]);
  });

  it("queues no dictionary job when every lemma is queued or written", async () => {
    expect(await enqueueLexemeJobs("article0001")).toEqual({ lemmas: 0, jobs: 0 });
    expect(mockPrisma.aiJob.createMany).not.toHaveBeenCalled();
  });

  it("counts the open jobs of an article", async () => {
    lock.claimed = [
      { kind: "GLOSSARY", status: "CLAIMED", n: BigInt(1) },
      { kind: "LEXEME", status: "PENDING", n: BigInt(3) },
      { kind: "LEXEME", status: "CLAIMED", n: BigInt(1) },
    ];
    lock.claimed.push({ kind: "LESSON", status: "PENDING", n: BigInt(1) }, { kind: "QUIZ", status: "CLAIMED", n: BigInt(1) });
    expect(await articleQueueStatus("article0001")).toEqual({
      glossaryJobs: 1,
      glossaryClaimed: true,
      lexemeJobs: 4,
      lessonJobs: 1,
      quizJobs: 1,
    });
  });
});

describe("lesson jobs", () => {
  beforeEach(() => {
    for (const fn of Object.values(mockLesson)) fn.mockReset();
    mockPrisma.aiJob.count.mockReset();
  });

  const lessonRow = {
    id: "job0000000004",
    kind: "LESSON",
    payload: { articleId: "article0001", input: "ARTICLE:\n1. It was taken over.\n\nALREADY IN THE WORD BANK:\n(none)" },
    leaseToken: TOKEN,
    leaseUntil: later(),
    attempts: 1,
  };
  const answer = {
    grammarPoints: [
      {
        sentence: 1,
        quote: "was taken over",
        title: "Câu bị động",
        pattern: "S + was + V3",
        explanationVi: "Bị động thì quá khứ đơn.",
        exampleEn: "It was built in 1990.",
        exampleVi: "Nó được xây năm 1990.",
      },
    ],
    phrases: [],
  };

  it("are made for published articles that need one, after glossaries and before dictionary work", async () => {
    mockLesson.findArticlesNeedingLesson.mockResolvedValue(["article0001"]);
    mockLesson.lessonJobInput.mockResolvedValue(lessonRow.payload.input);

    await claimJobs({ limit: 2, kinds: ["lesson"] });

    expect(mockLesson.findArticlesNeedingLesson).toHaveBeenCalledWith(2, { skipQueued: true });
    expect(mockService.findArticlesNeedingGlossary).not.toHaveBeenCalled();
    const { data } = (mockPrisma.aiJob.create.mock.calls[0] as unknown[])[0] as { data: Record<string, unknown> };
    expect(data).toEqual({ kind: "LESSON", subjects: ["article0001"], payload: { ...lessonRow.payload, version: LESSON_VERSION } });
  });

  it("are handed out with the lesson prompt and nothing in expected, between glossaries and dictionary entries", async () => {
    lock.claimed = [lexemeRow, lessonRow, glossaryRow];
    const jobs = await claimJobs({ limit: 5 });
    expect(jobs.map((j) => j.kind)).toEqual(["glossary", "lesson", "lexeme"]);
    expect(jobs[1]).toMatchObject({ instructions: LESSON_SYSTEM, schemaName: "article_lesson", expected: [], input: lessonRow.payload.input });
    const claimSql = mockPrisma.$queryRaw.mock.calls.find((c) => (c[0] as unknown as string[]).join("?").includes("SKIP LOCKED"))!;
    expect((claimSql[0] as unknown as string[]).join("?")).toContain("WHEN 'LESSON' THEN 2");
    // Each claim records the lesson prompt version it hands out.
    expect((claimSql[0] as unknown as string[]).join("?")).toContain("jsonb_set");
    expect(claimSql).toContain(LESSON_VERSION);
  });

  it("saves a lesson, closing the job in the same transaction", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...lessonRow, status: "CLAIMED" });
    mockLesson.saveLesson.mockImplementation(async (_id: string, _out: unknown, _model: string, opts: { beforeSave: (tx: unknown) => Promise<void> }) => {
      await opts.beforeSave(mockPrisma);
      return { status: "saved", grammar: 1, phrases: 2, dropped: ['phrase "x": not in the article'] };
    });

    const outcome = await submitResult({ id: lessonRow.id, leaseToken: TOKEN, output: answer, model: "muse-spark" });

    expect(outcome).toEqual({ status: "done", saved: 3, missing: ['phrase "x": not in the article'], discarded: false });
    // Claimed before the prompt version was recorded: saved, but left out of date to be asked again.
    expect(mockLesson.saveLesson).toHaveBeenCalledWith("article0001", answer, "queue:muse-spark", expect.objectContaining({ version: 0 }));
    const close = (mockPrisma.aiJob.updateMany.mock.calls.at(-1) as unknown[])[0] as { where: Record<string, unknown>; data: Record<string, unknown> };
    expect(close.where).toMatchObject({ id: lessonRow.id, leaseToken: TOKEN, status: "CLAIMED" });
    expect(close.data).toMatchObject({ status: "DONE", model: "queue:muse-spark" });
    expect(mockRevalidate).toHaveBeenCalled();
  });

  it("saves against the prompt version the claim handed out", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...lessonRow, payload: { ...lessonRow.payload, version: LESSON_VERSION }, status: "CLAIMED" });
    mockLesson.saveLesson.mockResolvedValue({ status: "saved", grammar: 1, phrases: 0, dropped: [] });
    await submitResult({ id: lessonRow.id, leaseToken: TOKEN, output: answer });
    expect(mockLesson.saveLesson).toHaveBeenCalledWith("article0001", answer, expect.any(String), expect.objectContaining({ version: LESSON_VERSION }));
  });

  it("keeps the job held and says why when no grammar quote is in the article", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...lessonRow, status: "CLAIMED" });
    mockLesson.saveLesson.mockResolvedValue({ status: "invalid", message: "No grammar point has a quote found in the article.", dropped: ["grammar \"x\": quote is not in the article"] });

    const outcome = await submitResult({ id: lessonRow.id, leaseToken: TOKEN, output: answer });

    expect(outcome.status).toBe("invalid");
    expect(mockPrisma.aiJob.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "DONE" }) }));
  });

  it("refuses an answer that breaks the schema", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...lessonRow, status: "CLAIMED" });
    const outcome = await submitResult({ id: lessonRow.id, leaseToken: TOKEN, output: { grammarPoints: "none" } });
    expect(outcome.status).toBe("invalid");
    expect(mockLesson.saveLesson).not.toHaveBeenCalled();
  });

  it("reports a lost claim when the job was closed while saving", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...lessonRow, status: "CLAIMED" });
    mockLesson.saveLesson.mockRejectedValue(new LessonSaveAborted("gone"));
    expect(await submitResult({ id: lessonRow.id, leaseToken: TOKEN, output: answer })).toEqual({ status: "lease_lost" });
  });

  it("an admin can queue one, but not a second while one is open", async () => {
    mockLesson.lessonJobInput.mockResolvedValue("ARTICLE:\n1. Hi.");
    expect(await enqueueLessonJob("article0001")).toEqual({ status: "queued" });
    mockPrisma.aiJob.count.mockResolvedValue(1);
    expect(await enqueueLessonJob("article0001")).toEqual({ status: "already_queued" });
    mockLesson.lessonJobInput.mockResolvedValue(null);
    expect(await enqueueLessonJob("gone")).toEqual({ status: "not_found" });
  });
});

describe("quiz jobs", () => {
  beforeEach(() => {
    for (const fn of Object.values(mockQuiz)) fn.mockReset();
    for (const fn of Object.values(mockLesson)) fn.mockReset();
    mockPrisma.aiJob.count.mockReset();
  });

  const quizRow = {
    id: "job0000000005",
    kind: "QUIZ",
    payload: { articleId: "article0001", input: "ARTICLE:\n1. Credit grew 15.5% this year." },
    leaseToken: TOKEN,
    leaseUntil: later(),
    attempts: 1,
  };
  const question = (n: number) => ({
    type: "detail",
    question: `Question ${n}?`,
    questionVi: `Câu hỏi ${n}?`,
    options: ["15.5%", "5%", "50%", "1.5%"],
    answer: 0,
    sentence: 1,
    explanationVi: "Câu 1 nói tín dụng tăng 15,5%.",
  });
  const answer = { questions: [question(1), question(2), question(3)] };

  it("are made for published articles that need one, after lessons", async () => {
    mockLesson.findArticlesNeedingLesson.mockResolvedValue([]);
    mockQuiz.findArticlesNeedingQuiz.mockResolvedValue(["article0001"]);
    mockQuiz.quizJobInput.mockResolvedValue(quizRow.payload.input);

    await claimJobs({ limit: 2, kinds: ["lesson", "quiz"] });

    expect(mockQuiz.findArticlesNeedingQuiz).toHaveBeenCalledWith(2, { skipQueued: true });
    expect(mockLesson.findArticlesNeedingLesson.mock.invocationCallOrder[0]).toBeLessThan(
      mockQuiz.findArticlesNeedingQuiz.mock.invocationCallOrder[0]
    );
    const { data } = (mockPrisma.aiJob.create.mock.calls[0] as unknown[])[0] as { data: Record<string, unknown> };
    expect(data).toEqual({ kind: "QUIZ", subjects: ["article0001"], payload: { ...quizRow.payload, version: QUIZ_VERSION } });
  });

  it("are not made when the worker does not ask for them", async () => {
    await claimJobs({ limit: 2, kinds: ["lesson"] });
    expect(mockQuiz.findArticlesNeedingQuiz).not.toHaveBeenCalled();
  });

  it("are handed out with the quiz prompt and nothing in expected, after lessons and before dictionary entries", async () => {
    const lessonRow = { ...quizRow, id: "job0000000004", kind: "LESSON" };
    lock.claimed = [lexemeRow, quizRow, lessonRow, glossaryRow];
    const jobs = await claimJobs({ limit: 5 });
    expect(jobs.map((j) => j.kind)).toEqual(["glossary", "lesson", "quiz", "lexeme"]);
    expect(jobs[2]).toMatchObject({ instructions: QUIZ_SYSTEM, schemaName: "article_quiz", expected: [], input: quizRow.payload.input });
    const claimSql = mockPrisma.$queryRaw.mock.calls.find((c) => (c[0] as unknown as string[]).join("?").includes("SKIP LOCKED"))!;
    expect((claimSql[0] as unknown as string[]).join("?")).toContain("WHEN 'QUIZ' THEN 3");
    expect(claimSql).toContain(QUIZ_VERSION);
  });

  it("saves a quiz, closing the job in the same transaction", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...quizRow, payload: { ...quizRow.payload, version: QUIZ_VERSION }, status: "CLAIMED" });
    mockQuiz.saveQuiz.mockImplementation(async (_id: string, _out: unknown, _model: string, opts: { beforeSave: (tx: unknown) => Promise<void> }) => {
      await opts.beforeSave(mockPrisma);
      return { status: "saved", questions: 3, dropped: ["Question 4: two options are the same."] };
    });

    const outcome = await submitResult({ id: quizRow.id, leaseToken: TOKEN, output: answer, model: "muse-spark" });

    expect(outcome).toEqual({ status: "done", saved: 3, missing: ["Question 4: two options are the same."], discarded: false });
    expect(mockQuiz.saveQuiz).toHaveBeenCalledWith("article0001", answer, "queue:muse-spark", expect.objectContaining({ version: QUIZ_VERSION }));
    const close = (mockPrisma.aiJob.updateMany.mock.calls.at(-1) as unknown[])[0] as { where: Record<string, unknown>; data: Record<string, unknown> };
    expect(close.where).toMatchObject({ id: quizRow.id, leaseToken: TOKEN, status: "CLAIMED" });
    expect(close.data).toMatchObject({ status: "DONE", model: "queue:muse-spark" });
    expect(mockRevalidate).toHaveBeenCalled();
  });

  it("keeps the job held and lists the problems when too few questions hold up", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...quizRow, status: "CLAIMED" });
    mockQuiz.saveQuiz.mockResolvedValue({
      status: "invalid",
      message: "Only 2 question(s) hold up; at least 3 are needed.",
      dropped: ["Question 3: sentence 9 is not in the article (1-1)."],
    });

    const outcome = await submitResult({ id: quizRow.id, leaseToken: TOKEN, output: answer });

    expect(outcome).toEqual({
      status: "invalid",
      issues: [
        { path: "output.questions", message: "Only 2 question(s) hold up; at least 3 are needed." },
        { path: "output.questions", message: "Question 3: sentence 9 is not in the article (1-1)." },
      ],
    });
    expect(mockPrisma.aiJob.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "DONE" }) }));
  });

  it("refuses an answer that breaks the schema", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...quizRow, status: "CLAIMED" });
    const outcome = await submitResult({ id: quizRow.id, leaseToken: TOKEN, output: { questions: [{ type: "essay" }] } });
    expect(outcome.status).toBe("invalid");
    expect(mockQuiz.saveQuiz).not.toHaveBeenCalled();
  });

  it("closes the job without saving when the article was deleted", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...quizRow, status: "CLAIMED" });
    mockQuiz.saveQuiz.mockResolvedValue({ status: "not_found" });
    expect(await submitResult({ id: quizRow.id, leaseToken: TOKEN, output: answer })).toEqual({
      status: "done",
      saved: 0,
      missing: [],
      discarded: true,
    });
  });

  it("reports a lost claim when the job was closed while saving", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...quizRow, status: "CLAIMED" });
    mockQuiz.saveQuiz.mockRejectedValue(new QuizSaveAborted("gone"));
    expect(await submitResult({ id: quizRow.id, leaseToken: TOKEN, output: answer })).toEqual({ status: "lease_lost" });
  });

  it("an admin can queue one, but not a second while one is open", async () => {
    mockQuiz.quizJobInput.mockResolvedValue("ARTICLE:\n1. Hi.");
    expect(await enqueueQuizJob("article0001")).toEqual({ status: "queued" });
    mockPrisma.aiJob.count.mockResolvedValue(1);
    expect(await enqueueQuizJob("article0001")).toEqual({ status: "already_queued" });
    mockQuiz.quizJobInput.mockResolvedValue(null);
    expect(await enqueueQuizJob("gone")).toEqual({ status: "not_found" });
  });
});

describe("audio jobs, which belong to the audio worker", () => {
  const audioRow = {
    id: "job0000000009",
    kind: "AUDIO",
    payload: { articleId: "article0001", contentHash: "a".repeat(64), voice: "af_heart", version: 1 },
    leaseToken: TOKEN,
    leaseUntil: later(),
    attempts: 1,
  };

  /** Every value bound into the claim's SQL, the kinds list included. */
  function claimValues(): unknown[] {
    const call = mockPrisma.$queryRaw.mock.calls.find((c) => (c[0] as unknown as string[]).join("?").includes("SKIP LOCKED"))!;
    return (call as unknown[]).slice(1).flatMap((v) => (v && typeof v === "object" && "values" in v ? (v as { values: unknown[] }).values : [v]));
  }

  it("are never handed to Muse, whatever kinds it asks for", async () => {
    await claimJobs({ limit: 3 });
    expect(claimValues()).toEqual(expect.arrayContaining(["GLOSSARY", "LEXEME", "ARTICLE", "LESSON"]));
    expect(claimValues()).not.toContain("AUDIO");
  });

  it("cannot be answered or given back through Muse's routes", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValue({ ...audioRow, status: "CLAIMED" });
    expect(await submitResult({ id: audioRow.id, leaseToken: TOKEN, output: { entries: [] } })).toEqual({ status: "not_found" });
    expect(await failJob({ id: audioRow.id, leaseToken: TOKEN, reason: "x" })).toEqual({ status: "not_found" });
    expect(mockPrisma.aiJob.updateMany).not.toHaveBeenCalled();
  });

  it("can be given back by the audio worker, and Muse's jobs cannot", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValueOnce({ ...audioRow, status: "CLAIMED" });
    expect(await failJob({ id: audioRow.id, leaseToken: TOKEN, scope: "audio" })).toEqual({ status: "released", willRetry: true });
    mockPrisma.aiJob.findUnique.mockResolvedValueOnce(held(glossaryRow));
    expect(await failJob({ id: glossaryRow.id, leaseToken: TOKEN, scope: "audio" })).toEqual({ status: "not_found" });
  });

  it("are left out of the counts Muse sees", async () => {
    mockPrisma.aiJob.groupBy.mockResolvedValueOnce([
      { kind: "GLOSSARY", status: "PENDING", _count: { _all: 2 } },
      { kind: "AUDIO", status: "PENDING", _count: { _all: 5 } },
    ] as never);
    expect(await queueStats()).toEqual({ glossary: { pending: 2 }, lexeme: {}, article: {}, lesson: {}, quiz: {} });
  });
});
