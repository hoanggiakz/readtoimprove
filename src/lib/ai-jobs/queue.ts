import { z } from "zod/v4";
import { Prisma, type AiJob, type AiJobKind } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { revalidatePublicContent } from "@/lib/public-cache";
import {
  GLOSSARY_BATCH_SIZE,
  GLOSSARY_SYSTEM,
  LEXEME_BATCH_SIZE,
  LEXEME_SYSTEM,
  glossaryPrompt,
  glossaryResponseSchema,
  lexemePrompt,
  lexemeResponseSchema,
  toGlossaryEntries,
  toLexemeDrafts,
} from "@/lib/glossary/generate";
import { glossaryBatchSchema, lexemeBatchSchema } from "@/lib/glossary/schemas";
import {
  findArticlesNeedingGlossary,
  loadGlossarySource,
  missingLexemeLemmas,
  saveGlossaryEntries,
  saveLexemeDrafts,
  seenSenses,
} from "@/lib/glossary/service";
import { NOW_UTC, type AiJobKindName } from "@/lib/ai-jobs/sql";
import {
  AI_TARGET_LEVELS,
  SYSTEM_PROMPT as ARTICLE_SYSTEM,
  aiArticleOutputSchema,
  buildArticleDraft,
  buildUserPrompt,
  type CategoryChoice,
} from "@/lib/ai/bilingual-article";
import { toResponseSchema } from "@/lib/ai/gemini";
import { SaveAbortedError, saveArticleDraft, sourceUrlVariants, type ArticleSourceFields } from "@/lib/ai/save-article";
import { logAudit } from "@/lib/security";
import { LESSON_SYSTEM, LESSON_VERSION, lessonOutputSchema } from "@/lib/lesson/plan";
import {
  LESSON_SCHEMA_NAME,
  LessonSaveAborted,
  findArticlesNeedingLesson,
  lessonJobInput,
  lessonResponseSchema,
  saveLesson,
} from "@/lib/lesson/service";
import { QUIZ_SYSTEM, QUIZ_VERSION, quizOutputSchema } from "@/lib/quiz/plan";
import { QUIZ_SCHEMA_NAME, QuizSaveAborted, findArticlesNeedingQuiz, quizJobInput, quizResponseSchema, saveQuiz } from "@/lib/quiz/service";

/** How long a claim holds a job; a worker that has not answered by then loses it. */
export const LEASE_MINUTES = 30;
/** Claims a job may have; after the last one runs out or is given back, the job fails for good. */
export const MAX_ATTEMPTS = 3;
/** Jobs one claim may take. */
export const MAX_CLAIM = 10;
/** Finished and failed jobs are deleted after this many days. */
const KEEP_FINISHED_DAYS = 14;
/** Any number, the same in every call: only one claim fills the queue at a time. */
const TOP_UP_LOCK_KEY = 0x41_49_4a_42; // "AIJB"

export type WorkerJobKind = "glossary" | "lexeme" | "article" | "lesson" | "quiz";
export const WORKER_JOB_KINDS = ["glossary", "lexeme", "article", "lesson", "quiz"] as const satisfies readonly WorkerJobKind[];

const KIND_NAME: Record<WorkerJobKind, AiJobKindName> = {
  glossary: "GLOSSARY",
  lexeme: "LEXEME",
  article: "ARTICLE",
  lesson: "LESSON",
  quiz: "QUIZ",
};
const WORKER_KIND: Record<AiJobKindName, WorkerJobKind> = {
  GLOSSARY: "glossary",
  LEXEME: "lexeme",
  ARTICLE: "article",
  LESSON: "lesson",
  QUIZ: "quiz",
};
/**
 * Claim order: an admin waits for an article; glossaries come before the
 * dictionary work made from them; a lesson and a quiz (one per article, seen
 * by readers) before the long tail of dictionary entries. The claim's SQL
 * follows it.
 */
const KIND_RANK: Record<AiJobKindName, number> = { ARTICLE: 0, GLOSSARY: 1, LESSON: 2, QUIZ: 3, LEXEME: 4 };

const glossaryPayloadSchema = z.object({
  articleId: z.string(),
  words: z.array(z.string()),
  input: z.string(),
  /** An admin asked for these words again: the answers replace the meanings they have. */
  replace: z.boolean().optional(),
  /** Words of that rewrite still to ask once this job is done. */
  redoLater: z.array(z.string()).optional(),
});
const lexemePayloadSchema = z.object({ lemmas: z.array(z.string()), input: z.string() });
const lessonPayloadSchema = z.object({
  articleId: z.string(),
  input: z.string(),
  /** LESSON_VERSION of the prompt the worker was handed, set at each claim; jobs claimed before it was kept count as 0. */
  version: z.number().int().optional(),
});
const quizPayloadSchema = z.object({
  articleId: z.string(),
  input: z.string(),
  /** QUIZ_VERSION of the prompt the worker was handed, set at each claim. */
  version: z.number().int().optional(),
});
const articlePayloadSchema = z.object({
  adminId: z.string(),
  request: z.object({
    sourceName: z.string(),
    sourceUrl: z.string(),
    targetLevel: z.enum(AI_TARGET_LEVELS),
    originalPublishedAt: z.string().nullish(),
    thumbnailUrl: z.string().nullish(),
    videoUrl: z.string().nullish(),
  }),
  input: z.string(),
  /** Set once the draft is saved. */
  result: z.object({ articleId: z.string(), slug: z.string() }).optional(),
});
type GlossaryPayload = z.infer<typeof glossaryPayloadSchema>;
type LexemePayload = z.infer<typeof lexemePayloadSchema>;
type ArticlePayload = z.infer<typeof articlePayloadSchema>;
type LessonPayload = z.infer<typeof lessonPayloadSchema>;
type QuizPayload = z.infer<typeof quizPayloadSchema>;

/** What every job of a kind asks; the prompts are the ones Meta and Gemini get. */
const TASKS = {
  GLOSSARY: { instructions: GLOSSARY_SYSTEM, schemaName: "glossary_batch", responseSchema: glossaryResponseSchema },
  LEXEME: { instructions: LEXEME_SYSTEM, schemaName: "lexeme_batch", responseSchema: lexemeResponseSchema },
  ARTICLE: { instructions: ARTICLE_SYSTEM, schemaName: "ai_article", responseSchema: toResponseSchema(aiArticleOutputSchema) },
  LESSON: { instructions: LESSON_SYSTEM, schemaName: LESSON_SCHEMA_NAME, responseSchema: lessonResponseSchema },
  QUIZ: { instructions: QUIZ_SYSTEM, schemaName: QUIZ_SCHEMA_NAME, responseSchema: quizResponseSchema },
} as const;

/** One job as the worker receives it. */
export interface WorkerJob {
  id: string;
  kind: WorkerJobKind;
  leaseToken: string;
  leaseExpiresAt: string;
  attempt: number;
  /** The system prompt. */
  instructions: string;
  /** The user message: the material to work on. */
  input: string;
  /** The answer must be one JSON object that follows this JSON Schema. */
  responseSchema: Record<string, unknown>;
  schemaName: string;
  /** Every one of these must get an entry: `word` for a glossary, `lemma` for the dictionary. Empty for an article, a lesson and a quiz. */
  expected: string[];
  resultPath: string;
  failPath: string;
}

interface ClaimedRow {
  id: string;
  kind: AiJobKindName;
  payload: Prisma.JsonValue;
  leaseToken: string;
  leaseUntil: Date;
  attempts: number;
}

function toWorkerJob(row: ClaimedRow): WorkerJob {
  const task = TASKS[row.kind];
  let input: string;
  let expected: string[] = [];
  if (row.kind === "GLOSSARY") {
    ({ input, words: expected } = glossaryPayloadSchema.parse(row.payload));
  } else if (row.kind === "LEXEME") {
    ({ input, lemmas: expected } = lexemePayloadSchema.parse(row.payload));
  } else if (row.kind === "LESSON") {
    ({ input } = lessonPayloadSchema.parse(row.payload));
  } else if (row.kind === "QUIZ") {
    ({ input } = quizPayloadSchema.parse(row.payload));
  } else {
    ({ input } = articlePayloadSchema.parse(row.payload));
  }
  return {
    id: row.id,
    kind: WORKER_KIND[row.kind],
    leaseToken: row.leaseToken,
    leaseExpiresAt: new Date(row.leaseUntil).toISOString(),
    attempt: row.attempts,
    instructions: task.instructions,
    input,
    responseSchema: task.responseSchema,
    schemaName: task.schemaName,
    expected,
    resultPath: `/api/ai-jobs/${row.id}/result`,
    failPath: `/api/ai-jobs/${row.id}/fail`,
  };
}

/**
 * Claims that ran out go back to the queue, or fail for good after
 * MAX_ATTEMPTS. Without `kind`, jobs of every kind (audio ones included).
 */
export async function releaseExpiredLeases(now: Date, kind?: AiJobKind): Promise<void> {
  const expired = { status: "CLAIMED" as const, leaseUntil: { lt: now }, ...(kind ? { kind } : {}) };
  const cleared = { leaseToken: null, leaseUntil: null, error: "Hết thời gian giữ job mà worker chưa trả kết quả." };
  await prisma.aiJob.updateMany({
    where: { ...expired, attempts: { gte: MAX_ATTEMPTS } },
    data: { ...cleared, status: "FAILED", completedAt: now },
  });
  await prisma.aiJob.updateMany({ where: expired, data: { ...cleared, status: "PENDING" } });
}

export async function deleteOldJobs(now: Date, kind?: AiJobKind): Promise<void> {
  await prisma.aiJob.deleteMany({
    where: {
      ...(kind ? { kind } : {}),
      status: { in: ["DONE", "FAILED"] },
      updatedAt: { lt: new Date(now.getTime() - KEEP_FINISHED_DAYS * 24 * 60 * 60 * 1000) },
    },
  });
}

type Tx = Prisma.TransactionClient;
type GlossarySource = NonNullable<Awaited<ReturnType<typeof loadGlossarySource>>>;

/**
 * The next glossary job of an article: words of a rewrite (`redo`) while any
 * are left, then words with no meaning yet. Null when nothing is left to ask.
 */
function glossaryJobPayload(articleId: string, source: GlossarySource, redo?: string[]): GlossaryPayload | null {
  if (redo) {
    const keys = new Set(source.keys);
    const left = redo.filter((k) => keys.has(k));
    if (left.length > 0) {
      const words = left.slice(0, GLOSSARY_BATCH_SIZE);
      const later = left.slice(GLOSSARY_BATCH_SIZE);
      return {
        articleId,
        words,
        input: glossaryPrompt(source.sentences, words),
        replace: true,
        ...(later.length > 0 ? { redoLater: later } : {}),
      };
    }
  }
  const words = source.keys.filter((k) => !source.entries[k]).slice(0, GLOSSARY_BATCH_SIZE);
  return words.length > 0 ? { articleId, words, input: glossaryPrompt(source.sentences, words) } : null;
}

function hasOpenGlossaryJob(tx: Tx, articleId: string): Promise<boolean> {
  return tx.aiJob
    .count({ where: { kind: "GLOSSARY", status: { in: ["PENDING", "CLAIMED"] }, subjects: { has: articleId } } })
    .then((n) => n > 0);
}

/** Runs `work` while no claim can fill the queue, so two jobs never ask for the same thing. */
function withQueueLock<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${TOP_UP_LOCK_KEY})`;
      return work(tx);
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
}

/**
 * Queues the next glossary job of one article, unless it already has one
 * waiting or being written (two answers must never race for one glossary).
 */
async function queueNextGlossaryJob(articleId: string, redo?: string[]): Promise<"open" | "nothing" | GlossaryPayload> {
  return withQueueLock(async (tx) => {
    if (await hasOpenGlossaryJob(tx, articleId)) return "open";
    const source = await loadGlossarySource(articleId);
    const payload = source ? glossaryJobPayload(articleId, source, redo) : null;
    if (!payload) return "nothing";
    await tx.aiJob.create({ data: { kind: "GLOSSARY", subjects: [articleId], payload } });
    return payload;
  });
}

/**
 * Glossary jobs for published articles whose glossary misses words, one job
 * (up to GLOSSARY_BATCH_SIZE words) per article at a time, so two answers
 * never race for the same glossary. An article whose text changed but has no
 * new word is brought up to date here, without any AI.
 */
async function topUpGlossaryJobs(tx: Tx, want: number): Promise<void> {
  const pending = await tx.aiJob.count({ where: { kind: "GLOSSARY", status: "PENDING" } });
  if (pending >= want) return;
  const articleIds = await findArticlesNeedingGlossary(want - pending, { skipQueued: true });
  for (const articleId of articleIds) {
    const source = await loadGlossarySource(articleId);
    if (!source) continue;
    const payload = glossaryJobPayload(articleId, source);
    if (!payload) {
      await saveGlossaryEntries(articleId, {}, source.model);
      continue;
    }
    await tx.aiJob.create({ data: { kind: "GLOSSARY", subjects: [articleId], payload } });
  }
}

/** Dictionary jobs of LEXEME_BATCH_SIZE lemmas for words that have no entry yet. */
async function topUpLexemeJobs(tx: Tx, want: number): Promise<void> {
  const pending = await tx.aiJob.count({ where: { kind: "LEXEME", status: "PENDING" } });
  if (pending >= want) return;
  const lemmas = await missingLexemeLemmas(null, (want - pending) * LEXEME_BATCH_SIZE, { skipQueued: true });
  if (lemmas.length === 0) return;
  const senses = await seenSenses(lemmas);
  for (let i = 0; i < lemmas.length; i += LEXEME_BATCH_SIZE) {
    const batch = lemmas.slice(i, i + LEXEME_BATCH_SIZE);
    const payload: LexemePayload = {
      lemmas: batch,
      input: lexemePrompt(batch.map((lemma) => ({ lemma, seen: senses.get(lemma) ?? [] }))),
    };
    await tx.aiJob.create({ data: { kind: "LEXEME", subjects: batch, payload } });
  }
}

/** Lesson jobs (grammar points and phrases) for published articles with none or an out-of-date one. */
async function topUpLessonJobs(tx: Tx, want: number): Promise<void> {
  const pending = await tx.aiJob.count({ where: { kind: "LESSON", status: "PENDING" } });
  if (pending >= want) return;
  const articleIds = await findArticlesNeedingLesson(want - pending, { skipQueued: true });
  for (const articleId of articleIds) {
    const input = await lessonJobInput(articleId);
    if (!input) continue;
    const payload: LessonPayload = { articleId, input, version: LESSON_VERSION };
    await tx.aiJob.create({ data: { kind: "LESSON", subjects: [articleId], payload } });
  }
}

/** Quiz jobs (comprehension questions) for published articles with none or an out-of-date one. */
async function topUpQuizJobs(tx: Tx, want: number): Promise<void> {
  const pending = await tx.aiJob.count({ where: { kind: "QUIZ", status: "PENDING" } });
  if (pending >= want) return;
  const articleIds = await findArticlesNeedingQuiz(want - pending, { skipQueued: true });
  for (const articleId of articleIds) {
    const input = await quizJobInput(articleId);
    if (!input) continue;
    const payload: QuizPayload = { articleId, input, version: QUIZ_VERSION };
    await tx.aiJob.create({ data: { kind: "QUIZ", subjects: [articleId], payload } });
  }
}

/**
 * Makes jobs from what the site is missing, until each asked kind has `want`
 * waiting. A claim that finds another one already doing this skips it.
 */
async function topUp(kinds: AiJobKindName[], want: number): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${TOP_UP_LOCK_KEY}) AS locked`;
      if (!locked) return;
      // Glossaries first: they make words tappable, and dictionary work comes from them.
      if (kinds.includes("GLOSSARY")) await topUpGlossaryJobs(tx, want);
      if (kinds.includes("LESSON")) await topUpLessonJobs(tx, want);
      if (kinds.includes("QUIZ")) await topUpQuizJobs(tx, want);
      if (kinds.includes("LEXEME")) await topUpLexemeJobs(tx, want);
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
}

/** Hands up to `limit` jobs to the worker, glossaries first, each held for LEASE_MINUTES. */
export async function claimJobs({
  limit,
  kinds = [...WORKER_JOB_KINDS],
}: {
  limit: number;
  kinds?: WorkerJobKind[];
}): Promise<WorkerJob[]> {
  const now = new Date();
  const take = Math.max(1, Math.min(MAX_CLAIM, Math.floor(limit)));
  const kindNames = [...new Set(kinds)].map((k) => KIND_NAME[k]);
  if (kindNames.length === 0) return [];

  await releaseExpiredLeases(now);
  await deleteOldJobs(now);
  // Articles come only from admins; the queue makes the study-data jobs itself.
  const madeHere = kindNames.filter((k) => k !== "ARTICLE");
  if (madeHere.length > 0) await topUp(madeHere, take);

  const rows = await prisma.$queryRaw<ClaimedRow[]>`
    WITH picked AS (
      SELECT "id" FROM "AiJob"
      WHERE "status" = 'PENDING'
        AND "kind" IN (${Prisma.join(kindNames.map((k) => Prisma.sql`${k}::"AiJobKind"`))})
      ORDER BY CASE "kind" WHEN 'ARTICLE' THEN 0 WHEN 'GLOSSARY' THEN 1 WHEN 'LESSON' THEN 2 WHEN 'QUIZ' THEN 3 ELSE 4 END, "createdAt"
      LIMIT ${take}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "AiJob" j
    SET "status" = 'CLAIMED',
        "leaseToken" = gen_random_uuid()::text,
        "leaseUntil" = ${NOW_UTC} + make_interval(mins => ${LEASE_MINUTES}),
        "attempts" = j."attempts" + 1,
        -- The lesson or quiz prompt this claim hands out, so the answer is saved against it.
        "payload" = CASE WHEN j."kind" = 'LESSON'
                         THEN jsonb_set(j."payload", '{version}', to_jsonb(${LESSON_VERSION}::int))
                         WHEN j."kind" = 'QUIZ'
                         THEN jsonb_set(j."payload", '{version}', to_jsonb(${QUIZ_VERSION}::int))
                         ELSE j."payload" END,
        "updatedAt" = ${NOW_UTC}
    FROM picked
    WHERE j."id" = picked."id"
    RETURNING j."id", j."kind", j."payload", j."leaseToken", j."leaseUntil", j."attempts"`;

  rows.sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind]);
  return rows.map(toWorkerJob);
}

/** How the worker named its model, kept short and plain, marked as coming through the queue. */
export function workerModelLabel(raw: unknown): string {
  const clean = typeof raw === "string" ? raw.replace(/[^\w.:/()\- ]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) : "";
  return `queue:${clean || "worker"}`;
}

type LeaseCheck = { ok: true; job: AiJob } | { ok: false; reason: "not_found" | "lease_lost" };

/**
 * Which worker a job belongs to: AUDIO jobs to the audio worker
 * (/api/audio-jobs), every other kind to the AI worker (/api/ai-jobs). To the
 * other worker a job does not exist.
 */
export type JobScope = "ai" | "audio";

function inScope(kind: AiJobKind, scope: JobScope): boolean {
  return (kind === "AUDIO") === (scope === "audio");
}

/** The job, if the caller still holds its claim. */
export async function heldJob(id: string, leaseToken: string, now: Date, scope: JobScope = "ai"): Promise<LeaseCheck> {
  const job = await prisma.aiJob.findUnique({ where: { id } });
  if (!job || !inScope(job.kind, scope)) return { ok: false, reason: "not_found" };
  const held = job.status === "CLAIMED" && job.leaseToken === leaseToken && job.leaseUntil !== null && job.leaseUntil > now;
  return held ? { ok: true, job } : { ok: false, reason: "lease_lost" };
}

export interface ResultIssue {
  path: string;
  message: string;
}

export type SubmitOutcome =
  | { status: "not_found" }
  | { status: "lease_lost" }
  | { status: "invalid"; issues: ResultIssue[] }
  | { status: "done"; saved: number; missing: string[]; discarded: boolean; articleId?: string };

function invalid(message: string, path = "output"): SubmitOutcome {
  return { status: "invalid", issues: [{ path, message }] };
}

/**
 * Checks a worker's answer and saves it. An answer that does not follow the
 * schema, or has no entry for anything asked, leaves the job claimed, so the
 * worker can fix it and send it again before its claim runs out.
 */
export async function submitResult({
  id,
  leaseToken,
  output,
  model,
}: {
  id: string;
  leaseToken: string;
  output: unknown;
  model?: unknown;
}): Promise<SubmitOutcome> {
  const now = new Date();
  const check = await heldJob(id, leaseToken, now);
  if (!check.ok) return { status: check.reason };
  const { job } = check;
  const label = workerModelLabel(model);

  if (job.kind === "ARTICLE") return submitArticle(job, leaseToken, output, label, now);
  // heldJob already hides audio jobs from this queue; this keeps them out of the dictionary path below.
  if (job.kind === "AUDIO") return { status: "not_found" };
  if (job.kind === "LESSON") return submitLesson(job, leaseToken, output, label, now);
  if (job.kind === "QUIZ") return submitQuiz(job, leaseToken, output, label, now);

  let saved = 0;
  let missing: string[] = [];
  let discarded = false;
  let glossary: GlossaryPayload | null = null;
  if (job.kind === "GLOSSARY") {
    const parsed = glossaryBatchSchema.safeParse(output);
    if (!parsed.success) return { status: "invalid", issues: toIssues(parsed.error) };
    const payload = glossaryPayloadSchema.parse(job.payload);
    glossary = payload;
    const entries = toGlossaryEntries(parsed.data, payload.words);
    if (Object.keys(entries).length === 0) return invalid("Không có mục nào khớp với các từ trong expected.", "output.entries");
    const result = await saveGlossaryEntries(payload.articleId, entries, label, { replace: payload.replace === true });
    discarded = result === null;
    saved = result?.added ?? 0;
    missing = payload.words.filter((w) => !entries[w]);
  } else {
    const parsed = lexemeBatchSchema.safeParse(output);
    if (!parsed.success) return { status: "invalid", issues: toIssues(parsed.error) };
    const payload = lexemePayloadSchema.parse(job.payload);
    const drafts = toLexemeDrafts(parsed.data, payload.lemmas);
    if (drafts.length === 0) return invalid("Không có mục nào khớp với các lemma trong expected.", "output.entries");
    saved = await saveLexemeDrafts(drafts, label);
    const written = new Set(drafts.map((d) => d.lemma));
    missing = payload.lemmas.filter((l) => !written.has(l));
  }

  await prisma.aiJob.updateMany({
    where: { id, leaseToken, status: "CLAIMED" },
    data: {
      status: "DONE",
      leaseToken: null,
      leaseUntil: null,
      completedAt: now,
      model: label,
      error: discarded ? "Bài viết đã bị xoá; kết quả bị bỏ." : null,
    },
  });
  if (saved > 0) revalidatePublicContent();
  // The rest of the article comes next, drafts included (the claim's own top-up
  // only looks at published articles). Only after progress, so an answer that
  // keeps skipping a word cannot loop.
  if (glossary && !discarded && (saved > 0 || glossary.redoLater)) {
    try {
      await queueNextGlossaryJob(glossary.articleId, glossary.redoLater);
    } catch (error) {
      console.error("[ai-jobs] Could not queue the next glossary job:", error);
    }
  }
  return { status: "done", saved, missing, discarded };
}

/**
 * Checks an article with the same rules as Gemini's and saves it as a DRAFT.
 * Closing the job happens in the article's transaction, so two answers to one
 * job can never make two drafts.
 */
async function submitArticle(job: AiJob, leaseToken: string, output: unknown, label: string, now: Date): Promise<SubmitOutcome> {
  const parsed = aiArticleOutputSchema.safeParse(output);
  if (!parsed.success) return { status: "invalid", issues: toIssues(parsed.error) };
  const payload = articlePayloadSchema.parse(job.payload);
  const categories = await prisma.category.findMany({
    select: { id: true, slug: true, nameEn: true, nameVi: true },
    orderBy: { orderIndex: "asc" },
  });

  let draft;
  try {
    draft = buildArticleDraft(
      parsed.data,
      categories.map((c) => c.slug)
    );
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "Bài viết rỗng.", "output.sentences");
  }

  let article;
  try {
    article = await saveArticleDraft({
      draft,
      source: payload.request as ArticleSourceFields,
      categories,
      beforeCreate: async (tx) => {
        const { count } = await tx.aiJob.updateMany({
          where: { id: job.id, leaseToken, status: "CLAIMED", leaseUntil: { gt: now } },
          data: { status: "DONE", leaseToken: null, leaseUntil: null, completedAt: now, model: label, error: null },
        });
        if (count === 0) throw new SaveAbortedError("The claim ran out or the job is no longer held.");
      },
    });
  } catch (error) {
    if (error instanceof SaveAbortedError) return { status: "lease_lost" };
    throw error;
  }

  const result: ArticlePayload = { ...payload, result: { articleId: article.id, slug: article.slug } };
  await prisma.aiJob.update({ where: { id: job.id }, data: { payload: result } });
  await logAudit({
    userId: payload.adminId,
    action: "ARTICLE_AI_GENERATED",
    entity: "Article",
    entityId: article.id,
    details: {
      slug: article.slug,
      sourceUrl: payload.request.sourceUrl,
      targetLevel: payload.request.targetLevel,
      model: label,
      jobId: job.id,
      sentences: draft.sentences.length,
      vocabulary: draft.vocabulary.length,
    },
  });
  return { status: "done", saved: 1, missing: draft.droppedVocabulary, discarded: false, articleId: article.id };
}

/**
 * Saves a lesson against the article as it is now. The job is closed in the
 * lesson's transaction, so two answers to one job cannot both be saved.
 */
async function submitLesson(job: AiJob, leaseToken: string, output: unknown, label: string, now: Date): Promise<SubmitOutcome> {
  const parsed = lessonOutputSchema.safeParse(output);
  if (!parsed.success) return { status: "invalid", issues: toIssues(parsed.error) };
  const payload = lessonPayloadSchema.parse(job.payload);
  const close = (error: string | null) => ({
    status: "DONE" as const,
    leaseToken: null,
    leaseUntil: null,
    completedAt: now,
    model: label,
    error,
  });

  let outcome;
  try {
    outcome = await saveLesson(payload.articleId, parsed.data, label, {
      // A job asked with an older prompt is saved but stays out of date, so it is asked again.
      version: payload.version ?? 0,
      beforeSave: async (tx) => {
        const { count } = await tx.aiJob.updateMany({
          where: { id: job.id, leaseToken, status: "CLAIMED", leaseUntil: { gt: now } },
          data: close(null),
        });
        if (count === 0) throw new LessonSaveAborted("The claim ran out or the job is no longer held.");
      },
    });
  } catch (error) {
    if (error instanceof LessonSaveAborted) return { status: "lease_lost" };
    throw error;
  }

  if (outcome.status === "invalid") {
    return {
      status: "invalid",
      issues: [
        { path: "output.grammarPoints", message: `${outcome.message} Copy each quote exactly from its sentence.` },
        ...outcome.dropped.slice(0, 10).map((message) => ({ path: "output", message })),
      ],
    };
  }
  if (outcome.status === "not_found") {
    await prisma.aiJob.updateMany({
      where: { id: job.id, leaseToken, status: "CLAIMED" },
      data: close("Bài viết đã bị xoá; kết quả bị bỏ."),
    });
    return { status: "done", saved: 0, missing: [], discarded: true };
  }
  revalidatePublicContent();
  return { status: "done", saved: outcome.grammar + outcome.phrases, missing: outcome.dropped, discarded: false };
}

/**
 * Saves a quiz against the article as it is now. The job is closed in the
 * quiz's transaction, so two answers to one job cannot both be saved.
 */
async function submitQuiz(job: AiJob, leaseToken: string, output: unknown, label: string, now: Date): Promise<SubmitOutcome> {
  const parsed = quizOutputSchema.safeParse(output);
  if (!parsed.success) return { status: "invalid", issues: toIssues(parsed.error) };
  const payload = quizPayloadSchema.parse(job.payload);
  const close = (error: string | null) => ({
    status: "DONE" as const,
    leaseToken: null,
    leaseUntil: null,
    completedAt: now,
    model: label,
    error,
  });

  let outcome;
  try {
    outcome = await saveQuiz(payload.articleId, parsed.data, label, {
      // A job asked with an older prompt is saved but stays out of date, so it is asked again.
      version: payload.version ?? 0,
      beforeSave: async (tx) => {
        const { count } = await tx.aiJob.updateMany({
          where: { id: job.id, leaseToken, status: "CLAIMED", leaseUntil: { gt: now } },
          data: close(null),
        });
        if (count === 0) throw new QuizSaveAborted("The claim ran out or the job is no longer held.");
      },
    });
  } catch (error) {
    if (error instanceof QuizSaveAborted) return { status: "lease_lost" };
    throw error;
  }

  if (outcome.status === "invalid") {
    return {
      status: "invalid",
      issues: [
        { path: "output.questions", message: outcome.message },
        ...outcome.dropped.slice(0, 10).map((message) => ({ path: "output.questions", message })),
      ],
    };
  }
  if (outcome.status === "not_found") {
    await prisma.aiJob.updateMany({
      where: { id: job.id, leaseToken, status: "CLAIMED" },
      data: close("Bài viết đã bị xoá; kết quả bị bỏ."),
    });
    return { status: "done", saved: 0, missing: [], discarded: true };
  }
  revalidatePublicContent();
  return { status: "done", saved: outcome.questions, missing: outcome.dropped, discarded: false };
}

function toIssues(error: z.ZodError): ResultIssue[] {
  return error.issues.slice(0, 20).map((issue) => ({
    path: ["output", ...issue.path.map(String)].join("."),
    message: issue.message,
  }));
}

export type FailOutcome = { status: "not_found" } | { status: "lease_lost" } | { status: "released"; willRetry: boolean };

/** The worker gives a job back: it goes to the queue again, or fails for good after MAX_ATTEMPTS. */
export async function failJob({
  id,
  leaseToken,
  reason,
  scope = "ai",
}: {
  id: string;
  leaseToken: string;
  reason?: unknown;
  scope?: JobScope;
}): Promise<FailOutcome> {
  const now = new Date();
  const check = await heldJob(id, leaseToken, now, scope);
  if (!check.ok) return { status: check.reason };
  const willRetry = check.job.attempts < MAX_ATTEMPTS;
  const message = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim().slice(0, 500) : "";
  await prisma.aiJob.updateMany({
    where: { id, leaseToken, status: "CLAIMED" },
    data: {
      status: willRetry ? "PENDING" : "FAILED",
      leaseToken: null,
      leaseUntil: null,
      error: message || "Worker trả job lại mà không nêu lý do.",
      completedAt: willRetry ? null : now,
    },
  });
  return { status: "released", willRetry };
}

/** Jobs by kind and status, for the worker to see how much is left. Audio jobs are not the AI worker's and are left out. */
export async function queueStats(): Promise<Record<WorkerJobKind, Record<string, number>>> {
  const rows = await prisma.aiJob.groupBy({ by: ["kind", "status"], _count: { _all: true } });
  const stats: Record<WorkerJobKind, Record<string, number>> = { glossary: {}, lexeme: {}, article: {}, lesson: {}, quiz: {} };
  for (const row of rows) {
    if (row.kind === "AUDIO") continue;
    stats[WORKER_KIND[row.kind]][row.status.toLowerCase()] = row._count._all;
  }
  return stats;
}

export type GlossaryEnqueueOutcome =
  | { status: "queued"; words: number }
  | { status: "already_queued" }
  | { status: "up_to_date" }
  | { status: "not_found" };

/**
 * Queues the glossary of one article an admin asked for, published or not.
 * With `force`, every word is asked again and the answers replace the
 * meanings it has; the jobs follow one another, a batch at a time.
 */
export async function enqueueGlossaryJob(articleId: string, { force = false }: { force?: boolean } = {}): Promise<GlossaryEnqueueOutcome> {
  const source = await loadGlossarySource(articleId);
  if (!source) return { status: "not_found" };
  const outcome = await queueNextGlossaryJob(articleId, force ? source.keys : undefined);
  if (outcome === "open") return { status: "already_queued" };
  if (outcome === "nothing") {
    // Nothing to ask: still mark the glossary as made from today's text.
    await saveGlossaryEntries(articleId, {}, source.model);
    return { status: "up_to_date" };
  }
  const words = force ? source.keys.length : source.keys.filter((k) => !source.entries[k]).length;
  return { status: "queued", words };
}

/** Lemmas one admin request may queue at most. */
const MAX_LEMMAS_PER_REQUEST = 600;

/** Queues dictionary entries for the article's words that have none and are not queued yet. */
export async function enqueueLexemeJobs(articleId: string): Promise<{ lemmas: number; jobs: number }> {
  return withQueueLock(async (tx) => {
    const lemmas = await missingLexemeLemmas(articleId, MAX_LEMMAS_PER_REQUEST, { skipQueued: true });
    if (lemmas.length === 0) return { lemmas: 0, jobs: 0 };
    const senses = await seenSenses(lemmas);
    const data: Prisma.AiJobCreateManyInput[] = [];
    for (let i = 0; i < lemmas.length; i += LEXEME_BATCH_SIZE) {
      const batch = lemmas.slice(i, i + LEXEME_BATCH_SIZE);
      const payload: LexemePayload = {
        lemmas: batch,
        input: lexemePrompt(batch.map((lemma) => ({ lemma, seen: senses.get(lemma) ?? [] }))),
      };
      data.push({ kind: "LEXEME", subjects: batch, payload });
    }
    await tx.aiJob.createMany({ data });
    return { lemmas: lemmas.length, jobs: data.length };
  });
}

export type LessonEnqueueOutcome = { status: "queued" } | { status: "already_queued" } | { status: "not_found" };

/** Queues the lesson of one article an admin asked for, published or not, even when it has one. */
export async function enqueueLessonJob(articleId: string): Promise<LessonEnqueueOutcome> {
  const input = await lessonJobInput(articleId);
  if (!input) return { status: "not_found" };
  return withQueueLock(async (tx) => {
    const open = await tx.aiJob.count({
      where: { kind: "LESSON", status: { in: ["PENDING", "CLAIMED"] }, subjects: { has: articleId } },
    });
    if (open > 0) return { status: "already_queued" };
    const payload: LessonPayload = { articleId, input, version: LESSON_VERSION };
    await tx.aiJob.create({ data: { kind: "LESSON", subjects: [articleId], payload } });
    return { status: "queued" };
  });
}

export type QuizEnqueueOutcome = { status: "queued" } | { status: "already_queued" } | { status: "not_found" };

/** Queues the quiz of one article an admin asked for, published or not, even when it has one. */
export async function enqueueQuizJob(articleId: string): Promise<QuizEnqueueOutcome> {
  const input = await quizJobInput(articleId);
  if (!input) return { status: "not_found" };
  return withQueueLock(async (tx) => {
    const open = await tx.aiJob.count({
      where: { kind: "QUIZ", status: { in: ["PENDING", "CLAIMED"] }, subjects: { has: articleId } },
    });
    if (open > 0) return { status: "already_queued" };
    const payload: QuizPayload = { articleId, input, version: QUIZ_VERSION };
    await tx.aiJob.create({ data: { kind: "QUIZ", subjects: [articleId], payload } });
    return { status: "queued" };
  });
}

/** Jobs still waiting or being written for one article: its glossary, lesson and quiz, and dictionary entries of its words. */
export interface ArticleQueueStatus {
  glossaryJobs: number;
  /** The worker is writing the glossary right now. */
  glossaryClaimed: boolean;
  lexemeJobs: number;
  lessonJobs: number;
  quizJobs: number;
}

export async function articleQueueStatus(articleId: string): Promise<ArticleQueueStatus> {
  const rows = await prisma.$queryRaw<{ kind: string; status: string; n: bigint }[]>`
    SELECT j."kind"::text AS kind, j."status"::text AS status, COUNT(*) AS n
    FROM "AiJob" j
    WHERE j."status" IN ('PENDING', 'CLAIMED')
      AND ((j."kind" IN ('GLOSSARY', 'LESSON', 'QUIZ') AND ${articleId} = ANY(j."subjects"))
        OR (j."kind" = 'LEXEME'
            AND j."subjects" && ARRAY(SELECT al."lemma" FROM "ArticleLemma" al WHERE al."articleId" = ${articleId})))
    GROUP BY 1, 2`;
  const count = (kind: string, status?: string) =>
    rows.filter((r) => r.kind === kind && (!status || r.status === status)).reduce((sum, r) => sum + Number(r.n), 0);
  return {
    glossaryJobs: count("GLOSSARY"),
    glossaryClaimed: count("GLOSSARY", "CLAIMED") > 0,
    lexemeJobs: count("LEXEME"),
    lessonJobs: count("LESSON"),
    quizJobs: count("QUIZ"),
  };
}

/** Queues an article an admin asked for. The prompt is built now, with today's categories. */
export async function enqueueArticleJob({
  adminId,
  request,
  categories,
}: {
  adminId: string;
  request: ArticleSourceFields & { sourceText: string; editorNotes?: string | null };
  categories: CategoryChoice[];
}): Promise<string> {
  const payload: ArticlePayload = {
    adminId,
    request: {
      sourceName: request.sourceName,
      sourceUrl: request.sourceUrl,
      targetLevel: request.targetLevel,
      originalPublishedAt: request.originalPublishedAt ?? null,
      thumbnailUrl: request.thumbnailUrl || null,
      videoUrl: request.videoUrl || null,
    },
    input: buildUserPrompt({ ...request, categories }),
  };
  const job = await prisma.aiJob.create({
    data: { kind: "ARTICLE", subjects: [request.sourceUrl], payload },
    select: { id: true },
  });
  return job.id;
}

/** An article job for this link that is still waiting or being written. */
export function findOpenArticleJob(sourceUrl: string) {
  return prisma.aiJob.findFirst({
    where: { kind: "ARTICLE", status: { in: ["PENDING", "CLAIMED"] }, subjects: { hasSome: sourceUrlVariants(sourceUrl) } },
    select: { id: true },
  });
}

export interface QueuedArticle {
  id: string;
  status: "pending" | "claimed" | "done" | "failed";
  sourceName: string;
  sourceUrl: string;
  targetLevel: string;
  attempts: number;
  error: string | null;
  model: string | null;
  createdAt: string;
  completedAt: string | null;
  article: { id: string; slug: string } | null;
}

/** The latest article jobs, newest first, for the admin's generator page. */
export async function listArticleJobs(limit: number): Promise<QueuedArticle[]> {
  const jobs = await prisma.aiJob.findMany({
    where: { kind: "ARTICLE" },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return jobs.map((job) => {
    const payload = articlePayloadSchema.safeParse(job.payload);
    const request = payload.success ? payload.data.request : null;
    const result = payload.success ? payload.data.result : undefined;
    return {
      id: job.id,
      status: job.status.toLowerCase() as QueuedArticle["status"],
      sourceName: request?.sourceName ?? "",
      sourceUrl: request?.sourceUrl ?? job.subjects[0] ?? "",
      targetLevel: request?.targetLevel ?? "",
      attempts: job.attempts,
      error: job.status === "DONE" ? null : job.error,
      model: job.model,
      createdAt: job.createdAt.toISOString(),
      completedAt: job.completedAt?.toISOString() ?? null,
      article: result ? { id: result.articleId, slug: result.slug } : null,
    };
  });
}
