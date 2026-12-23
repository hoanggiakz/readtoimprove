// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, mockService, mockRevalidate, lock } = vi.hoisted(() => {
  const lock = { locked: true, claimed: [] as unknown[] };
  const mockPrisma = {
    aiJob: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      count: vi.fn(async () => 0),
      create: vi.fn(async () => ({})),
      findUnique: vi.fn(),
      groupBy: vi.fn(async () => []),
    },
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
    mockRevalidate: vi.fn(),
  };
});
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/glossary/service", () => mockService);
vi.mock("@/lib/public-cache", () => ({ revalidatePublicContent: mockRevalidate }));

import { GLOSSARY_SYSTEM, LEXEME_BATCH_SIZE } from "@/lib/glossary/generate";
import { MAX_ATTEMPTS, claimJobs, failJob, submitResult, workerModelLabel } from "@/lib/ai-jobs/queue";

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
const held = (row: typeof glossaryRow | typeof lexemeRow, extra = {}) => ({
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
