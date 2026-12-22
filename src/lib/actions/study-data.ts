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

export async function getStudyDataStatusAction(articleId: unknown): Promise<ActionResult<StudyDataStatus>> {
  await requireAdmin();
  const id = articleIdSchema.safeParse(articleId);
  if (!id.success) return { success: false, error: "Mã bài viết không hợp lệ." };
  try {
    return { success: true, data: await getStudyDataStatus(id.data) };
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
