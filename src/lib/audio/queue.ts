import { z } from "zod/v4";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { revalidatePublicContent } from "@/lib/public-cache";
import { NOW_UTC } from "@/lib/ai-jobs/sql";
import { LEASE_MINUTES, deleteOldJobs, failJob, heldJob, releaseExpiredLeases, type FailOutcome } from "@/lib/ai-jobs/queue";
import { getAudioPublicBase } from "@/lib/audio/auth";
import {
  AUDIO_VERSION,
  AUDIO_VOICE,
  CONTENT_HASH,
  audioContentHash,
  audioHashSql,
  audioObjectKey,
  checkTimings,
  type AudioIssue,
} from "@/lib/audio/content";

/** Jobs one claim may take: each is minutes of CPU for the worker. */
export const MAX_AUDIO_CLAIM = 5;
/**
 * Any number, the same in every call: whatever makes or changes audio jobs
 * holds it, so one article never gets two open jobs for the same content.
 */
const AUDIO_LOCK_KEY = 0x41_55_44_4f; // "AUDO"

type Tx = Prisma.TransactionClient;

const audioPayloadSchema = z.object({
  articleId: z.string(),
  contentHash: z.string().regex(CONTENT_HASH),
  voice: z.string(),
  version: z.number().int(),
});
type AudioPayload = z.infer<typeof audioPayloadSchema>;

function payloadOf(value: Prisma.JsonValue): AudioPayload | null {
  const parsed = audioPayloadSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function newPayload(articleId: string, contentHash: string): AudioPayload {
  return { articleId, contentHash, voice: AUDIO_VOICE, version: AUDIO_VERSION };
}

/** The English sentences of an article in order, or null when the article is gone. */
async function loadArticle(db: Tx | typeof prisma, articleId: string) {
  return db.article.findUnique({
    where: { id: articleId },
    select: {
      id: true,
      status: true,
      audioHash: true,
      sentences: { select: { id: true, textEn: true }, orderBy: { orderIndex: "asc" } },
    },
  });
}

function withAudioLock<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${AUDIO_LOCK_KEY})`;
      return work(tx);
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
}

function openAudioJobs(tx: Tx, articleId: string) {
  return tx.aiJob.findMany({
    where: { kind: "AUDIO", status: { in: ["PENDING", "CLAIMED"] }, subjects: { has: articleId } },
    select: { id: true, status: true, payload: true },
  });
}

export type AudioEnqueueOutcome =
  | { status: "queued"; contentHash: string }
  | { status: "already_queued" }
  | { status: "up_to_date" }
  | { status: "empty" }
  | { status: "not_published" }
  | { status: "not_found" };

/**
 * Makes sure the article's audio is, or will be, made from its English
 * sentences as they are now. Does nothing when its audio already matches, or
 * a job for this content is open. A waiting job made for older content is
 * pointed at the new content instead of adding a second one; a job being
 * read right now is left alone (its answer will be refused as stale).
 * With `publishedOnly`, drafts are skipped (the automatic hooks); an admin's
 * request queues drafts too.
 */
export async function enqueueAudio(
  articleId: string,
  { publishedOnly = false }: { publishedOnly?: boolean } = {}
): Promise<AudioEnqueueOutcome> {
  return withAudioLock(async (tx) => {
    const article = await loadArticle(tx, articleId);
    if (!article) return { status: "not_found" };
    if (publishedOnly && article.status !== "PUBLISHED") return { status: "not_published" };
    if (article.sentences.length === 0) return { status: "empty" };
    const contentHash = audioContentHash(article.sentences);
    if (article.audioHash === contentHash) return { status: "up_to_date" };

    const open = await openAudioJobs(tx, articleId);
    if (open.some((j) => payloadOf(j.payload)?.contentHash === contentHash)) return { status: "already_queued" };
    const waiting = open.find((j) => j.status === "PENDING");
    if (waiting) {
      await tx.aiJob.update({
        where: { id: waiting.id },
        data: { payload: newPayload(articleId, contentHash), attempts: 0, error: null },
      });
    } else {
      await tx.aiJob.create({ data: { kind: "AUDIO", subjects: [articleId], payload: newPayload(articleId, contentHash) } });
    }
    return { status: "queued", contentHash };
  });
}

/**
 * Published articles whose audio is missing or made from other content, with
 * no open audio job, and whose current content has not already failed for
 * good (that waits for an edit, an admin, or the failed job to be deleted).
 */
async function findArticlesNeedingAudio(tx: Tx, limit: number): Promise<{ id: string; hash: string }[]> {
  if (limit <= 0) return [];
  return tx.$queryRaw<{ id: string; hash: string }[]>`
    WITH current AS (
      SELECT s."articleId" AS id, ${audioHashSql()} AS hash
      FROM "Sentence" s
      JOIN "Article" a ON a."id" = s."articleId" AND a."status" = 'PUBLISHED'
      GROUP BY s."articleId"
    )
    SELECT c.id, c.hash
    FROM current c
    JOIN "Article" a ON a."id" = c.id
    WHERE a."audioHash" IS DISTINCT FROM c.hash
      AND NOT EXISTS (
        SELECT 1 FROM "AiJob" j
        WHERE j."kind" = 'AUDIO'
          AND c.id = ANY(j."subjects")
          AND (j."status" IN ('PENDING', 'CLAIMED')
               OR (j."status" = 'FAILED' AND j."payload"->>'contentHash' = c.hash)))
    ORDER BY a."publishedAt" DESC NULLS LAST, a."id"
    LIMIT ${limit}`;
}

/** Fills the audio queue from what published articles are missing, up to `want` waiting jobs. */
async function topUpAudioJobs(want: number): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${AUDIO_LOCK_KEY}) AS locked`;
      if (!locked) return;
      const pending = await tx.aiJob.count({ where: { kind: "AUDIO", status: "PENDING" } });
      const found = await findArticlesNeedingAudio(tx, want - pending);
      if (found.length === 0) return;
      await tx.aiJob.createMany({
        data: found.map((a) => ({ kind: "AUDIO" as const, subjects: [a.id], payload: newPayload(a.id, a.hash) })),
      });
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
}

/**
 * Queues audio for up to `limit` published articles that have none, or have
 * audio of older text, newest first (scripts/queue-audio-backfill.ts). With
 * `dryRun`, only lists them.
 */
export async function queueMissingAudio(limit: number, { dryRun = false }: { dryRun?: boolean } = {}) {
  return withAudioLock(async (tx) => {
    const found = await findArticlesNeedingAudio(tx, Math.max(0, Math.floor(limit)));
    if (!dryRun && found.length > 0) {
      await tx.aiJob.createMany({
        data: found.map((a) => ({ kind: "AUDIO" as const, subjects: [a.id], payload: newPayload(a.id, a.hash) })),
      });
    }
    return found;
  });
}

/** One job as the audio worker receives it. */
export interface AudioWorkerJob {
  id: string;
  kind: "audio";
  leaseToken: string;
  leaseExpiresAt: string;
  attempt: number;
  articleId: string;
  /** Send it back unchanged with the result. */
  contentHash: string;
  voice: string;
  version: number;
  /** Read in this order; one timing per sentence, with its id. */
  sentences: { id: string; en: string }[];
  /** Where to upload the MP3 in the bucket. */
  objectKey: string;
  /** The public URL of that file, to send back as `audioUrl`. */
  audioUrl: string;
  resultPath: string;
  failPath: string;
}

interface ClaimedAudioRow {
  id: string;
  payload: Prisma.JsonValue;
  leaseToken: string;
  leaseUntil: Date;
  attempts: number;
}

const close = (now: Date, error: string | null) => ({
  status: "DONE" as const,
  leaseToken: null,
  leaseUntil: null,
  completedAt: now,
  error,
});

/**
 * Checks a just-claimed job against the article as it is now. A job for
 * older content is pointed at the current content, or closed when another
 * open job already has it or the audio already matches it.
 */
async function prepareClaimed(row: ClaimedAudioRow, base: string, now: Date): Promise<AudioWorkerJob | null> {
  const payload = payloadOf(row.payload);
  const articleId = payload?.articleId;
  const ready = await withAudioLock(async (tx) => {
    const article = articleId ? await loadArticle(tx, articleId) : null;
    if (!payload || !article || article.sentences.length === 0) {
      await tx.aiJob.updateMany({
        where: { id: row.id, leaseToken: row.leaseToken },
        data: close(now, "Bài viết đã bị xoá hoặc không còn câu nào; bỏ job."),
      });
      return null;
    }
    const contentHash = audioContentHash(article.sentences);
    if (article.audioHash === contentHash) {
      await tx.aiJob.updateMany({ where: { id: row.id, leaseToken: row.leaseToken }, data: close(now, "Audio đã khớp nội dung; bỏ job.") });
      return null;
    }
    if (contentHash !== payload.contentHash) {
      const others = await openAudioJobs(tx, article.id);
      if (others.some((j) => j.id !== row.id && payloadOf(j.payload)?.contentHash === contentHash)) {
        await tx.aiJob.updateMany({
          where: { id: row.id, leaseToken: row.leaseToken },
          data: close(now, "Nội dung bài đã đổi và đã có job khác cho nội dung mới; bỏ job."),
        });
        return null;
      }
      await tx.aiJob.updateMany({
        where: { id: row.id, leaseToken: row.leaseToken },
        data: { payload: newPayload(article.id, contentHash) },
      });
    }
    return { article, contentHash };
  });
  if (!ready) return null;

  const { article, contentHash } = ready;
  const objectKey = audioObjectKey(article.id, contentHash);
  return {
    id: row.id,
    kind: "audio",
    leaseToken: row.leaseToken,
    leaseExpiresAt: new Date(row.leaseUntil).toISOString(),
    attempt: row.attempts,
    articleId: article.id,
    contentHash,
    voice: AUDIO_VOICE,
    version: AUDIO_VERSION,
    sentences: article.sentences.map((s) => ({ id: s.id, en: s.textEn })),
    objectKey,
    audioUrl: `${base}/${objectKey}`,
    resultPath: `/api/audio-jobs/${row.id}/result`,
    failPath: `/api/audio-jobs/${row.id}/fail`,
  };
}

/** Hands up to `limit` audio jobs to the audio worker, oldest first, each held for LEASE_MINUTES. */
export async function claimAudioJobs({ limit }: { limit: number }): Promise<AudioWorkerJob[]> {
  const base = getAudioPublicBase();
  if (!base) throw new Error("R2_PUBLIC_URL is not configured.");
  const now = new Date();
  const take = Math.max(1, Math.min(MAX_AUDIO_CLAIM, Math.floor(limit)));

  await releaseExpiredLeases(now, "AUDIO");
  await deleteOldJobs(now, "AUDIO");
  await topUpAudioJobs(take);

  const rows = await prisma.$queryRaw<ClaimedAudioRow[]>`
    WITH picked AS (
      SELECT "id" FROM "AiJob"
      WHERE "status" = 'PENDING' AND "kind" = 'AUDIO'
      ORDER BY "createdAt"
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
    RETURNING j."id", j."payload", j."leaseToken", j."leaseUntil", j."attempts"`;

  rows.sort((a, b) => a.id.localeCompare(b.id));
  const jobs: AudioWorkerJob[] = [];
  for (const row of rows) {
    const job = await prepareClaimed(row, base, now);
    if (job) jobs.push(job);
  }
  return jobs;
}

export type AudioSubmitOutcome =
  | { status: "not_found" }
  | { status: "lease_lost" }
  | { status: "invalid"; issues: AudioIssue[] }
  | { status: "stale"; queued: boolean }
  | { status: "discarded" }
  | { status: "done"; articleId: string; duration: number };

class StaleContent extends Error {}
class LeaseLost extends Error {}

/**
 * Checks the audio worker's answer and saves it on the article. Refused as
 * stale (and a job queued for the new content) when the article's English
 * sentences changed since the job was made: the file would not match them.
 * The job is closed in the same transaction as the save, and the save only
 * happens if the article's content still has this hash at that moment.
 */
export async function submitAudioResult({
  id,
  leaseToken,
  body,
}: {
  id: string;
  leaseToken: string;
  body: Record<string, unknown>;
}): Promise<AudioSubmitOutcome> {
  const now = new Date();
  const check = await heldJob(id, leaseToken, now, "audio");
  if (!check.ok) return { status: check.reason };
  const payload = payloadOf(check.job.payload);
  if (!payload) return { status: "not_found" };

  if (body.contentHash !== payload.contentHash) {
    return { status: "invalid", issues: [{ path: "contentHash", message: "Send back the contentHash from the claim, unchanged." }] };
  }

  const article = await loadArticle(prisma, payload.articleId);
  if (!article || article.sentences.length === 0) {
    await prisma.aiJob.updateMany({ where: { id, leaseToken, status: "CLAIMED" }, data: close(now, "Bài viết đã bị xoá; kết quả bị bỏ.") });
    return { status: "discarded" };
  }
  if (audioContentHash(article.sentences) !== payload.contentHash) return refuseStale(id, leaseToken, payload.articleId, now);

  const base = getAudioPublicBase();
  if (!base) throw new Error("R2_PUBLIC_URL is not configured.");
  const expectedUrl = `${base}/${audioObjectKey(payload.articleId, payload.contentHash)}`;
  if (body.audioUrl !== expectedUrl) {
    return { status: "invalid", issues: [{ path: "audioUrl", message: `audioUrl must be exactly ${expectedUrl}.` }] };
  }
  const checked = checkTimings(
    body.timings,
    body.duration,
    article.sentences.map((s) => s.id)
  );
  if (!checked.ok) return { status: "invalid", issues: checked.issues };

  try {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.aiJob.updateMany({
        where: { id, leaseToken, status: "CLAIMED", leaseUntil: { gt: now } },
        data: close(now, null),
      });
      if (count === 0) throw new LeaseLost();
      // The hash is worked out again in this statement, so an edit that landed
      // after the check above leaves the article untouched.
      const saved = await tx.$executeRaw`
        UPDATE "Article" a
        SET "audioUrl" = ${expectedUrl},
            "audioTimings" = ${JSON.stringify(checked.timings)}::jsonb,
            "audioDuration" = ${checked.duration},
            "audioVoice" = ${payload.voice},
            "audioHash" = ${payload.contentHash}
        WHERE a."id" = ${payload.articleId}
          AND (SELECT ${audioHashSql(payload.voice, payload.version)} FROM "Sentence" s WHERE s."articleId" = a."id") = ${payload.contentHash}`;
      if (saved === 0) throw new StaleContent();
    });
  } catch (error) {
    if (error instanceof LeaseLost) return { status: "lease_lost" };
    if (error instanceof StaleContent) return refuseStale(id, leaseToken, payload.articleId, now);
    throw error;
  }

  revalidatePublicContent();
  return { status: "done", articleId: payload.articleId, duration: checked.duration };
}

/** Closes a job whose content is out of date, and makes sure the new content has a job. */
async function refuseStale(id: string, leaseToken: string, articleId: string, now: Date): Promise<AudioSubmitOutcome> {
  await prisma.aiJob.updateMany({
    where: { id, leaseToken, status: "CLAIMED" },
    data: close(now, "Nội dung tiếng Anh của bài đã đổi sau khi giao job; kết quả bị bỏ."),
  });
  let queued = false;
  try {
    const outcome = await enqueueAudio(articleId);
    queued = outcome.status === "queued" || outcome.status === "already_queued";
  } catch (error) {
    console.error("[audio-jobs] Could not queue audio for the new content:", error);
  }
  return { status: "stale", queued };
}

/** The audio worker gives a job back: it waits again, or fails for good after the last attempt. */
export function failAudioJob(input: { id: string; leaseToken: string; reason?: unknown }): Promise<FailOutcome> {
  return failJob({ ...input, scope: "audio" });
}

/** The audio of one article as the admin panel shows it. */
export interface ArticleAudioStatus {
  /** none: no audio yet; ready: matches the text; stale: made from text that has changed since. */
  state: "none" | "ready" | "stale";
  duration: number | null;
  url: string | null;
  /** An audio job of this article waiting, or being read right now. */
  job: "pending" | "claimed" | null;
  /** Why the last job for the current text failed for good, if it did. */
  failed: string | null;
}

export async function articleAudioStatus(articleId: string): Promise<ArticleAudioStatus | null> {
  const [article, jobs] = await Promise.all([
    prisma.article.findUnique({
      where: { id: articleId },
      select: {
        audioHash: true,
        audioUrl: true,
        audioDuration: true,
        sentences: { select: { id: true, textEn: true }, orderBy: { orderIndex: "asc" } },
      },
    }),
    prisma.aiJob.findMany({
      where: { kind: "AUDIO", subjects: { has: articleId }, status: { in: ["PENDING", "CLAIMED", "FAILED"] } },
      select: { status: true, payload: true, error: true },
      orderBy: { updatedAt: "desc" },
    }),
  ]);
  if (!article) return null;
  const current = article.sentences.length > 0 ? audioContentHash(article.sentences) : null;
  const state = !article.audioHash || !article.audioUrl ? "none" : article.audioHash === current ? "ready" : "stale";
  const job = jobs.some((j) => j.status === "CLAIMED") ? "claimed" : jobs.some((j) => j.status === "PENDING") ? "pending" : null;
  const failed = jobs.find((j) => j.status === "FAILED" && payloadOf(j.payload)?.contentHash === current);
  return {
    state,
    duration: article.audioDuration,
    url: article.audioUrl,
    job,
    failed: state !== "ready" && !job && failed ? (failed.error ?? "Không rõ lý do.") : null,
  };
}
