import { z } from "zod/v4";
import { Prisma, type AiJob } from "@prisma/client";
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

export type WorkerJobKind = "glossary" | "lexeme" | "article";
export const WORKER_JOB_KINDS = ["glossary", "lexeme", "article"] as const satisfies readonly WorkerJobKind[];

const KIND_NAME: Record<WorkerJobKind, AiJobKindName> = { glossary: "GLOSSARY", lexeme: "LEXEME", article: "ARTICLE" };
const WORKER_KIND: Record<AiJobKindName, WorkerJobKind> = { GLOSSARY: "glossary", LEXEME: "lexeme", ARTICLE: "article" };
/** Claim order: an admin waits for an article; glossaries come before the dictionary work made from them. */
const KIND_RANK: Record<AiJobKindName, number> = { ARTICLE: 0, GLOSSARY: 1, LEXEME: 2 };

const glossaryPayloadSchema = z.object({ articleId: z.string(), words: z.array(z.string()), input: z.string() });
const lexemePayloadSchema = z.object({ lemmas: z.array(z.string()), input: z.string() });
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

/** What every job of a kind asks; the prompts are the ones Meta and Gemini get. */
const TASKS = {
  GLOSSARY: { instructions: GLOSSARY_SYSTEM, schemaName: "glossary_batch", responseSchema: glossaryResponseSchema },
  LEXEME: { instructions: LEXEME_SYSTEM, schemaName: "lexeme_batch", responseSchema: lexemeResponseSchema },
  ARTICLE: { instructions: ARTICLE_SYSTEM, schemaName: "ai_article", responseSchema: toResponseSchema(aiArticleOutputSchema) },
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
  /** Every one of these must get an entry: `word` for a glossary, `lemma` for the dictionary. Empty for an article. */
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

/** Claims that ran out go back to the queue, or fail for good after MAX_ATTEMPTS. */
async function releaseExpiredLeases(now: Date): Promise<void> {
  const expired = { status: "CLAIMED" as const, leaseUntil: { lt: now } };
  const cleared = { leaseToken: null, leaseUntil: null, error: "Hết thời gian giữ job mà worker chưa trả kết quả." };
  await prisma.aiJob.updateMany({
    where: { ...expired, attempts: { gte: MAX_ATTEMPTS } },
    data: { ...cleared, status: "FAILED", completedAt: now },
  });
  await prisma.aiJob.updateMany({ where: expired, data: { ...cleared, status: "PENDING" } });
}

async function deleteOldJobs(now: Date): Promise<void> {
  await prisma.aiJob.deleteMany({
    where: {
      status: { in: ["DONE", "FAILED"] },
      updatedAt: { lt: new Date(now.getTime() - KEEP_FINISHED_DAYS * 24 * 60 * 60 * 1000) },
    },
  });
}

type Tx = Prisma.TransactionClient;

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
    const words = source.keys.filter((k) => !source.entries[k]).slice(0, GLOSSARY_BATCH_SIZE);
    if (words.length === 0) {
      await saveGlossaryEntries(articleId, {}, source.model);
      continue;
    }
    const payload: GlossaryPayload = { articleId, words, input: glossaryPrompt(source.sentences, words) };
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
      ORDER BY CASE "kind" WHEN 'ARTICLE' THEN 0 WHEN 'GLOSSARY' THEN 1 ELSE 2 END, "createdAt"
      LIMIT ${take}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "AiJob" j
    SET "status" = 'CLAIMED',
        "leaseToken" = gen_random_uuid()::text,
        "leaseUntil" = ${NOW_UTC} + make_interval(mins => ${LEASE_MINUTES}),
        "attempts" = j."attempts" + 1,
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

/** The job, if the caller still holds its claim. */
async function heldJob(id: string, leaseToken: string, now: Date): Promise<LeaseCheck> {
  const job = await prisma.aiJob.findUnique({ where: { id } });
  if (!job) return { ok: false, reason: "not_found" };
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

  let saved = 0;
  let missing: string[] = [];
  let discarded = false;
  if (job.kind === "GLOSSARY") {
    const parsed = glossaryBatchSchema.safeParse(output);
    if (!parsed.success) return { status: "invalid", issues: toIssues(parsed.error) };
    const payload = glossaryPayloadSchema.parse(job.payload);
    const entries = toGlossaryEntries(parsed.data, payload.words);
    if (Object.keys(entries).length === 0) return invalid("Không có mục nào khớp với các từ trong expected.", "output.entries");
    const result = await saveGlossaryEntries(payload.articleId, entries, label);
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
}: {
  id: string;
  leaseToken: string;
  reason?: unknown;
}): Promise<FailOutcome> {
  const now = new Date();
  const check = await heldJob(id, leaseToken, now);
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

/** Jobs by kind and status, for the worker to see how much is left. */
export async function queueStats(): Promise<Record<WorkerJobKind, Record<string, number>>> {
  const rows = await prisma.aiJob.groupBy({ by: ["kind", "status"], _count: { _all: true } });
  const stats: Record<WorkerJobKind, Record<string, number>> = { glossary: {}, lexeme: {}, article: {} };
  for (const row of rows) stats[WORKER_KIND[row.kind]][row.status.toLowerCase()] = row._count._all;
  return stats;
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
