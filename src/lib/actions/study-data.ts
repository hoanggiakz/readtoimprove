"use server";

import { z } from "zod/v4";
import { requireAdmin, logAudit } from "@/lib/security";
import { rateLimit } from "@/lib/rate-limit";
import { AiGenerationError } from "@/lib/ai/gemini";
import { revalidatePublicContent } from "@/lib/public-cache";
import {
  buildArticleGlossary,
  fillMissingLexemes,
  getStudyDataStatus,
  type GlossaryBuildResult,
  type LexemeBatchResult,
  type StudyDataStatus,
} from "@/lib/glossary/service";
import type { ActionResult } from "@/lib/actions/admin";
import { isWorkerQueueEnabled } from "@/lib/ai-jobs/auth";
import { articleQueueStatus, enqueueGlossaryJob, enqueueLexemeJobs, type ArticleQueueStatus } from "@/lib/ai-jobs/queue";

/** Glossary builds per admin per hour; one is a few Gemini requests. */
const GLOSSARY_BUILDS_PER_HOUR = 30;
/** Dictionary batches per admin per hour; one batch is up to LEXEMES_PER_CALL entries. */
const LEXEME_BATCHES_PER_HOUR = 120;
/** Entries per call: small enough to finish well inside the function time limit. */
const LEXEMES_PER_CALL = 36;

const articleIdSchema = z.string().regex(/^[a-z0-9]{10,40}$/i);

function aiError(error: unknown, fallback: string): string {
  if (error instanceof AiGenerationError) return error.message;
  console.error(fallback, error);
  return fallback;
}

/** The study data of an article, and, when Muse writes it, the jobs still waiting for it. */
export type StudyDataView = StudyDataStatus & { queue: ArticleQueueStatus | null };

export async function getStudyDataStatusAction(articleId: unknown): Promise<ActionResult<StudyDataView>> {
  await requireAdmin();
  const id = articleIdSchema.safeParse(articleId);
  if (!id.success) return { success: false, error: "Mã bài viết không hợp lệ." };
  try {
    const [status, queue] = await Promise.all([
      getStudyDataStatus(id.data),
      isWorkerQueueEnabled() ? articleQueueStatus(id.data) : Promise.resolve(null),
    ]);
    return { success: true, data: { ...status, queue } };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Không đọc được trạng thái bảng tra." };
  }
}

/** Makes or updates the tap-to-translate glossary of one article. */
export async function generateGlossaryAction(
  articleId: unknown,
  options?: { force?: boolean }
): Promise<ActionResult<GlossaryBuildResult>> {
  const admin = await requireAdmin();
  const id = articleIdSchema.safeParse(articleId);
  if (!id.success) return { success: false, error: "Mã bài viết không hợp lệ." };

  const limit = await rateLimit(`ai-glossary:${admin.id}`, GLOSSARY_BUILDS_PER_HOUR, 60 * 60);
  if (!limit.success) {
    return { success: false, error: "Bạn đã tạo quá nhiều bảng tra trong một giờ qua. Vui lòng thử lại sau." };
  }

  let result;
  try {
    result = await buildArticleGlossary(id.data, { force: options?.force === true });
  } catch (error) {
    return { success: false, error: aiError(error, "Không tạo được bảng tra từ. Vui lòng thử lại.") };
  }

  await logAudit({
    userId: admin.id,
    action: "ARTICLE_GLOSSARY_GENERATED",
    entity: "Article",
    entityId: id.data,
    details: { ...result, force: options?.force === true },
  });
  revalidatePublicContent();
  return { success: true, data: result };
}

/** Writes dictionary entries for the article's words that do not have one yet, a batch at a time. */
export async function generateLexemesAction(articleId: unknown): Promise<ActionResult<LexemeBatchResult>> {
  const admin = await requireAdmin();
  const id = articleIdSchema.safeParse(articleId);
  if (!id.success) return { success: false, error: "Mã bài viết không hợp lệ." };

  const limit = await rateLimit(`ai-lexeme:${admin.id}`, LEXEME_BATCHES_PER_HOUR, 60 * 60);
  if (!limit.success) {
    return { success: false, error: "Bạn đã soạn quá nhiều mục từ điển trong một giờ qua. Vui lòng thử lại sau." };
  }

  let result;
  try {
    result = await fillMissingLexemes(id.data, LEXEMES_PER_CALL);
  } catch (error) {
    return { success: false, error: aiError(error, "Không soạn được mục từ điển. Vui lòng thử lại.") };
  }

  if (result.created > 0) {
    await logAudit({
      userId: admin.id,
      action: "LEXEMES_GENERATED",
      entity: "Article",
      entityId: id.data,
      details: { ...result },
    });
    revalidatePublicContent();
  }
  return { success: true, data: result };
}

/** Requests to Muse per admin per hour; each one only adds jobs to the queue. */
const QUEUE_REQUESTS_PER_HOUR = 60;

const QUEUE_OFF = "Hàng đợi Muse chưa bật: cần STUDY_DATA_AI=queue và AI_WORKER_TOKEN trên máy chủ.";

/** Hands the glossary of one article to Muse through the job queue. */
export async function queueGlossaryAction(
  articleId: unknown,
  options?: { force?: boolean }
): Promise<ActionResult<{ message: string }>> {
  const admin = await requireAdmin();
  const id = articleIdSchema.safeParse(articleId);
  if (!id.success) return { success: false, error: "Mã bài viết không hợp lệ." };
  if (!isWorkerQueueEnabled()) return { success: false, error: QUEUE_OFF };

  const limit = await rateLimit(`ai-queue:${admin.id}`, QUEUE_REQUESTS_PER_HOUR, 60 * 60);
  if (!limit.success) return { success: false, error: "Bạn đã gửi quá nhiều yêu cầu trong một giờ qua. Vui lòng thử lại sau." };

  const force = options?.force === true;
  let outcome;
  try {
    outcome = await enqueueGlossaryJob(id.data, { force });
  } catch (error) {
    console.error("Could not queue the glossary:", error);
    return { success: false, error: "Không gửi được việc cho Muse. Vui lòng thử lại." };
  }

  switch (outcome.status) {
    case "not_found":
      return { success: false, error: "Không tìm thấy bài viết." };
    case "already_queued":
      return { success: false, error: "Bảng tra của bài này đang chờ Muse viết. Muse làm xong đợt này sẽ tự làm tiếp phần còn lại." };
    case "up_to_date":
      return { success: true, data: { message: "Mọi từ trong bài đã có nghĩa, không cần gửi cho Muse." } };
  }

  await logAudit({
    userId: admin.id,
    action: "ARTICLE_GLOSSARY_QUEUED",
    entity: "Article",
    entityId: id.data,
    details: { words: outcome.words, force },
  });
  return {
    success: true,
    data: {
      message: `Đã gửi ${outcome.words} từ cho Muse${force ? " để soạn lại" : ""}. Muse sẽ làm ở lượt chạy tới (khoảng 30 phút một lượt), mỗi đợt tối đa 80 từ.`,
    },
  };
}

/** Hands the missing dictionary entries of an article's words to Muse through the job queue. */
export async function queueLexemesAction(articleId: unknown): Promise<ActionResult<{ message: string }>> {
  const admin = await requireAdmin();
  const id = articleIdSchema.safeParse(articleId);
  if (!id.success) return { success: false, error: "Mã bài viết không hợp lệ." };
  if (!isWorkerQueueEnabled()) return { success: false, error: QUEUE_OFF };

  const limit = await rateLimit(`ai-queue:${admin.id}`, QUEUE_REQUESTS_PER_HOUR, 60 * 60);
  if (!limit.success) return { success: false, error: "Bạn đã gửi quá nhiều yêu cầu trong một giờ qua. Vui lòng thử lại sau." };

  let queued;
  try {
    queued = await enqueueLexemeJobs(id.data);
  } catch (error) {
    console.error("Could not queue the dictionary entries:", error);
    return { success: false, error: "Không gửi được việc cho Muse. Vui lòng thử lại." };
  }
  if (queued.lemmas === 0) {
    return { success: true, data: { message: "Các từ còn thiếu đều đã nằm trong hàng đợi của Muse." } };
  }

  await logAudit({
    userId: admin.id,
    action: "LEXEMES_QUEUED",
    entity: "Article",
    entityId: id.data,
    details: { ...queued },
  });
  return {
    success: true,
    data: { message: `Đã gửi ${queued.lemmas} từ (${queued.jobs} job) cho Muse soạn từ điển. Muse sẽ làm ở lượt chạy tới.` },
  };
}
