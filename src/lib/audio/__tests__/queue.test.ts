// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockPrisma, state, mockRevalidate } = vi.hoisted(() => {
  const state = {
    article: null as unknown,
    found: [] as { id: string; hash: string }[],
    claimed: [] as unknown[],
    saved: 1,
  };
  const mockPrisma = {
    article: { findUnique: vi.fn(async () => state.article) },
    aiJob: {
      findUnique: vi.fn(),
      findMany: vi.fn(async () => [] as unknown[]),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 1 })),
      create: vi.fn(async () => ({})),
      createMany: vi.fn(async () => ({ count: 0 })),
      count: vi.fn(async () => 0),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes("pg_try_advisory_xact_lock")) return [{ locked: true }];
      if (sql.includes("pg_advisory_xact_lock")) return [{ locked: 1 }];
      if (sql.includes("SKIP LOCKED")) return state.claimed;
      return state.found;
    }),
    $executeRaw: vi.fn(async () => state.saved),
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(mockPrisma)),
  };
  return { mockPrisma, state, mockRevalidate: vi.fn() };
});
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/public-cache", () => ({ revalidatePublicContent: mockRevalidate }));

import { audioContentHash } from "@/lib/audio/content";
import { claimAudioJobs, enqueueAudio, submitAudioResult } from "@/lib/audio/queue";

const ARTICLE = "article0001";
const TOKEN = "0f8e2a4c-1b3d-4e5f-8a9b-0c1d2e3f4a5b";
const BASE = "https://audio.example.com";
const later = () => new Date(Date.now() + 10 * 60_000);

const sentences = [
  { id: "s1", textEn: "Credit grew 15.5%." },
  { id: "s2", textEn: "Banks lent more." },
];
const HASH = audioContentHash(sentences);
const OLD_HASH = "0".repeat(64);
const payload = (contentHash = HASH) => ({ articleId: ARTICLE, contentHash, voice: "af_heart", version: 1 });
const article = (extra = {}) => ({ id: ARTICLE, status: "PUBLISHED", audioHash: null, sentences, ...extra });
const heldJob = (extra = {}) => ({
  id: "job0000000001",
  kind: "AUDIO",
  status: "CLAIMED",
  payload: payload(),
  leaseToken: TOKEN,
  leaseUntil: later(),
  attempts: 1,
  ...extra,
});
const goodResult = (extra = {}) => ({
  leaseToken: TOKEN,
  contentHash: HASH,
  audioUrl: `${BASE}/audio/${ARTICLE}/${HASH}.mp3`,
  duration: 9.5,
  timings: [
    { id: "s1", start: 0, end: 4.2 },
    { id: "s2", start: 4.6, end: 9.1 },
  ],
  ...extra,
});

/** The SQL of every $queryRaw call, in order. */
const rawSql = () => mockPrisma.$queryRaw.mock.calls.map((c) => (c[0] as unknown as string[]).join("?"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("R2_PUBLIC_URL", `${BASE}/`);
  state.article = article();
  state.found = [];
  state.claimed = [];
  state.saved = 1;
  mockPrisma.aiJob.findMany.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

describe("enqueueAudio", () => {
  it("makes one job carrying the hash the server worked out, under the audio lock", async () => {
    expect(await enqueueAudio(ARTICLE)).toEqual({ status: "queued", contentHash: HASH });
    expect(mockPrisma.aiJob.create).toHaveBeenCalledWith({ data: { kind: "AUDIO", subjects: [ARTICLE], payload: payload() } });
    expect(rawSql()[0]).toContain("pg_advisory_xact_lock");
  });

  it("makes no second job while one for the same content is waiting or running", async () => {
    for (const status of ["PENDING", "CLAIMED"]) {
      mockPrisma.aiJob.findMany.mockResolvedValueOnce([{ id: "job1", status, payload: payload() }]);
      expect(await enqueueAudio(ARTICLE)).toEqual({ status: "already_queued" });
    }
    expect(mockPrisma.aiJob.create).not.toHaveBeenCalled();
    expect(mockPrisma.aiJob.update).not.toHaveBeenCalled();
  });

  it("points a waiting job made for older text at the new text instead of adding one", async () => {
    mockPrisma.aiJob.findMany.mockResolvedValueOnce([{ id: "job1", status: "PENDING", payload: payload(OLD_HASH) }]);
    expect(await enqueueAudio(ARTICLE)).toEqual({ status: "queued", contentHash: HASH });
    expect(mockPrisma.aiJob.update).toHaveBeenCalledWith({
      where: { id: "job1" },
      data: { payload: payload(), attempts: 0, error: null },
    });
    expect(mockPrisma.aiJob.create).not.toHaveBeenCalled();
  });

  it("adds a job for new text while the old text is being read, leaving that job alone", async () => {
    mockPrisma.aiJob.findMany.mockResolvedValueOnce([{ id: "job1", status: "CLAIMED", payload: payload(OLD_HASH) }]);
    expect((await enqueueAudio(ARTICLE)).status).toBe("queued");
    expect(mockPrisma.aiJob.update).not.toHaveBeenCalled();
    expect(mockPrisma.aiJob.create).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the audio already matches, the article is empty, gone, or a draft for the automatic hooks", async () => {
    state.article = article({ audioHash: HASH });
    expect(await enqueueAudio(ARTICLE)).toEqual({ status: "up_to_date" });
    state.article = article({ sentences: [] });
    expect(await enqueueAudio(ARTICLE)).toEqual({ status: "empty" });
    state.article = null;
    expect(await enqueueAudio(ARTICLE)).toEqual({ status: "not_found" });
    state.article = article({ status: "DRAFT" });
    expect(await enqueueAudio(ARTICLE, { publishedOnly: true })).toEqual({ status: "not_published" });
    expect(mockPrisma.aiJob.create).not.toHaveBeenCalled();
    // An admin may still queue the draft.
    expect((await enqueueAudio(ARTICLE)).status).toBe("queued");
  });

  it("makes no job when only the Vietnamese translation changed", async () => {
    state.article = article({
      audioHash: HASH,
      sentences: sentences.map((s) => ({ ...s, textVi: "bản dịch mới" })),
    });
    expect(await enqueueAudio(ARTICLE, { publishedOnly: true })).toEqual({ status: "up_to_date" });
    expect(mockPrisma.aiJob.create).not.toHaveBeenCalled();
  });
});

describe("claimAudioJobs", () => {
  it("takes only audio jobs, and hands out the sentences, the hash and where to upload", async () => {
    state.claimed = [heldJob()];
    const jobs = await claimAudioJobs({ limit: 1 });

    const claimSql = rawSql().find((sql) => sql.includes("SKIP LOCKED"))!;
    expect(claimSql).toContain(`"kind" = 'AUDIO'`);
    expect(jobs).toEqual([
      expect.objectContaining({
        id: "job0000000001",
        kind: "audio",
        articleId: ARTICLE,
        contentHash: HASH,
        voice: "af_heart",
        sentences: [
          { id: "s1", en: "Credit grew 15.5%." },
          { id: "s2", en: "Banks lent more." },
        ],
        objectKey: `audio/${ARTICLE}/${HASH}.mp3`,
        audioUrl: `${BASE}/audio/${ARTICLE}/${HASH}.mp3`,
        resultPath: "/api/audio-jobs/job0000000001/result",
        failPath: "/api/audio-jobs/job0000000001/fail",
      }),
    ]);
  });

  it("only releases and deletes audio jobs itself", async () => {
    await claimAudioJobs({ limit: 1 });
    for (const call of mockPrisma.aiJob.updateMany.mock.calls) expect((call as unknown[])[0]).toMatchObject({ where: { kind: "AUDIO" } });
    expect(mockPrisma.aiJob.deleteMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ kind: "AUDIO" }) }));
  });

  it("fills the queue from published articles whose audio is missing or out of date", async () => {
    state.found = [{ id: "article0002", hash: "b".repeat(64) }];
    await claimAudioJobs({ limit: 2 });
    expect(mockPrisma.aiJob.createMany).toHaveBeenCalledWith({
      data: [{ kind: "AUDIO", subjects: ["article0002"], payload: { articleId: "article0002", contentHash: "b".repeat(64), voice: "af_heart", version: 1 } }],
    });
  });

  it("points a job at the article's current text when it changed since the job was made", async () => {
    state.claimed = [heldJob({ payload: payload(OLD_HASH) })];
    const [job] = await claimAudioJobs({ limit: 1 });
    expect(job.contentHash).toBe(HASH);
    expect(mockPrisma.aiJob.updateMany).toHaveBeenCalledWith({
      where: { id: "job0000000001", leaseToken: TOKEN },
      data: { payload: payload() },
    });
  });

  it("drops a job whose article already has matching audio", async () => {
    state.claimed = [heldJob()];
    state.article = article({ audioHash: HASH });
    expect(await claimAudioJobs({ limit: 1 })).toEqual([]);
  });
});

describe("submitAudioResult", () => {
  beforeEach(() => mockPrisma.aiJob.findUnique.mockResolvedValue(heldJob()));

  it("saves the audio and closes the job in one transaction, guarded by the hash in SQL", async () => {
    expect(await submitAudioResult({ id: "job0000000001", leaseToken: TOKEN, body: goodResult() })).toEqual({
      status: "done",
      articleId: ARTICLE,
      duration: 9.5,
    });
    expect(mockPrisma.aiJob.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: "job0000000001", leaseToken: TOKEN, status: "CLAIMED" }),
      data: expect.objectContaining({ status: "DONE", error: null }),
    });
    const [strings, ...values] = mockPrisma.$executeRaw.mock.calls[0] as unknown as [string[], ...unknown[]];
    expect(strings.join("?")).toContain(`UPDATE "Article"`);
    expect(values).toEqual(expect.arrayContaining([`${BASE}/audio/${ARTICLE}/${HASH}.mp3`, 9.5, "af_heart", HASH]));
    expect(mockRevalidate).toHaveBeenCalled();
  });

  it("refuses a stale result with nothing saved, and queues the new text", async () => {
    state.article = article({ sentences: [sentences[0], { id: "s2", textEn: "Banks lent much more." }] });
    expect(await submitAudioResult({ id: "job0000000001", leaseToken: TOKEN, body: goodResult() })).toEqual({
      status: "stale",
      queued: true,
    });
    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    expect(mockPrisma.aiJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "DONE", error: expect.stringContaining("đã đổi") }) })
    );
    const newHash = audioContentHash(state.article ? (state.article as { sentences: typeof sentences }).sentences : []);
    expect(mockPrisma.aiJob.create).toHaveBeenCalledWith({ data: { kind: "AUDIO", subjects: [ARTICLE], payload: payload(newHash) } });
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it("refuses as stale when the text changed between the check and the save", async () => {
    state.saved = 0;
    const outcome = await submitAudioResult({ id: "job0000000001", leaseToken: TOKEN, body: goodResult() });
    expect(outcome.status).toBe("stale");
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it.each([
    ["a changed contentHash", { contentHash: "c".repeat(64) }, "contentHash"],
    ["a file on another host", { audioUrl: `https://evil.example.com/audio/${ARTICLE}/${HASH}.mp3` }, "audioUrl"],
    ["a file under another key", { audioUrl: `${BASE}/audio/${ARTICLE}/${OLD_HASH}.mp3` }, "audioUrl"],
    ["a missing sentence", { timings: [{ id: "s1", start: 0, end: 4.2 }] }, "timings"],
    ["start after end", { timings: [{ id: "s1", start: 5, end: 4.2 }, { id: "s2", start: 5, end: 9 }] }, "timings.0"],
  ])("refuses %s and keeps the job held", async (_label, change, path) => {
    const outcome = await submitAudioResult({ id: "job0000000001", leaseToken: TOKEN, body: goodResult(change) });
    expect(outcome.status).toBe("invalid");
    expect(outcome.status === "invalid" && outcome.issues[0].path).toBe(path);
    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    expect(mockPrisma.aiJob.updateMany).not.toHaveBeenCalled();
  });

  it("does not know Muse's jobs, and refuses a worker that lost the claim", async () => {
    mockPrisma.aiJob.findUnique.mockResolvedValueOnce(heldJob({ kind: "GLOSSARY" }));
    expect(await submitAudioResult({ id: "job0000000001", leaseToken: TOKEN, body: goodResult() })).toEqual({ status: "not_found" });
    mockPrisma.aiJob.findUnique.mockResolvedValueOnce(heldJob({ leaseToken: "other" }));
    expect(await submitAudioResult({ id: "job0000000001", leaseToken: TOKEN, body: goodResult() })).toEqual({ status: "lease_lost" });
    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
  });

  it("reports a lost claim when the job was closed while saving", async () => {
    mockPrisma.aiJob.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await submitAudioResult({ id: "job0000000001", leaseToken: TOKEN, body: goodResult() })).toEqual({ status: "lease_lost" });
    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
  });
});
