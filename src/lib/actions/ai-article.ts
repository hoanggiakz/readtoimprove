"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin, logAudit } from "@/lib/security";
import { rateLimit } from "@/lib/rate-limit";
import { buildArticleDraft } from "@/lib/ai/bilingual-article";
import { AiGenerationError, generateBilingualArticle } from "@/lib/ai/generate-article";
import {
  findArticleFromSource,
  saveArticleDraft,
  toParagraphs,
  type AiArticlePreview,
} from "@/lib/ai/save-article";
import { isArticleQueueEnabled } from "@/lib/ai-jobs/auth";
import { enqueueArticleJob, findOpenArticleJob, listArticleJobs, type QueuedArticle } from "@/lib/ai-jobs/queue";
import { fetchSourceArticle, SourceFetchError, type SourceArticle } from "@/lib/source-article";
import { aiArticleRequestSchema, sourceLinkSchema } from "@/validations/ai-article";
import type { ActionResult } from "@/lib/actions/admin";

const AI_GENERATIONS_PER_HOUR = 10;
const SOURCE_FETCHES_PER_HOUR = 40;

export type { AiArticlePreview, QueuedArticle };

export type AiArticleResult = ActionResult<{
  id: string;
  slug: string;
  vocabularyCount: number;
  droppedVocabulary: string[];
  preview: AiArticlePreview;
}> & {
  /** Set when an article from the same source URL already exists. */
  duplicateOf?: { id: string; slug: string; titleEn: string };
};

/**
 * Downloads a news article from a link and extracts its text, source name,
 * date and lead image, so the admin only has to paste the link.
 */
export async function fetchSourceArticleAction(rawUrl: unknown): Promise<ActionResult<SourceArticle>> {
  const admin = await requireAdmin();

  const parse = sourceLinkSchema.safeParse(rawUrl);
  if (!parse.success) {
    return { success: false, error: parse.error.issues[0]?.message ?? "Link bài gốc không hợp lệ." };
  }

  const limit = await rateLimit(`ai-source:${admin.id}`, SOURCE_FETCHES_PER_HOUR, 60 * 60);
  if (!limit.success) {
    return { success: false, error: "Bạn đã đọc quá nhiều link trong một giờ qua. Vui lòng thử lại sau." };
  }

  try {
    return { success: true, data: await fetchSourceArticle(parse.data) };
  } catch (error) {
    if (error instanceof SourceFetchError) return { success: false, error: error.message };
    console.error("Reading the source article failed:", error);
    return { success: false, error: "Không đọc được bài từ link này. Hãy dán nội dung bài thủ công." };
  }
}

/**
 * Generates a bilingual learning article from a source text with Gemini and
 * saves it as a DRAFT, so an admin always reviews it before publishing.
 */
export async function generateAiArticleAction(rawInput: unknown): Promise<AiArticleResult> {
  const admin = await requireAdmin();

  const parse = aiArticleRequestSchema.safeParse(rawInput);
  if (!parse.success) {
    return {
      success: false,
      error: "Dữ liệu đầu vào không hợp lệ",
      errors: parse.error.flatten().fieldErrors,
    };
  }
  const input = parse.data;

  // Checked before the rate limit and the AI call, so a duplicate costs nothing.
  if (!input.allowDuplicate) {
    const existing = await findArticleFromSource(input.sourceUrl);
    if (existing) {
      return {
        success: false,
        error: `Đã có bài viết từ nguồn này: "${existing.titleEn}".`,
        duplicateOf: existing,
      };
    }
  }

  const limit = await rateLimit(`ai-article:${admin.id}`, AI_GENERATIONS_PER_HOUR, 60 * 60);
  if (!limit.success) {
    return {
      success: false,
      error: `Bạn đã tạo ${AI_GENERATIONS_PER_HOUR} bài bằng AI trong một giờ qua. Vui lòng thử lại sau.`,
    };
  }

  const categories = await prisma.category.findMany({
    select: { id: true, slug: true, nameEn: true, nameVi: true, description: true },
    orderBy: { orderIndex: "asc" },
  });

  let result;
  try {
    result = await generateBilingualArticle({
      sourceName: input.sourceName,
      sourceUrl: input.sourceUrl,
      sourceText: input.sourceText,
      targetLevel: input.targetLevel,
      editorNotes: input.editorNotes,
      categories: categories.map(({ slug, nameEn, description }) => ({ slug, nameEn, description })),
    });
  } catch (error) {
    if (error instanceof AiGenerationError) return { success: false, error: error.message };
    console.error("AI article generation failed:", error);
    return { success: false, error: "Không gọi được dịch vụ AI. Vui lòng thử lại." };
  }

  let draft;
  try {
    draft = buildArticleDraft(
      result.output,
      categories.map((c) => c.slug)
    );
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "AI trả về bài viết rỗng." };
  }

  let article;
  try {
    article = await saveArticleDraft({ draft, source: input, categories });
  } catch (error) {
    console.error("Saving the AI article failed:", error);
    return {
      success: false,
      error: "AI đã soạn xong nhưng không lưu được vào cơ sở dữ liệu. Vui lòng thử lại sau ít phút.",
    };
  }
  const { chosenCategories } = article;

  await logAudit({
    userId: admin.id,
    action: "ARTICLE_AI_GENERATED",
    entity: "Article",
    entityId: article.id,
    details: {
      slug: article.slug,
      sourceUrl: input.sourceUrl,
      targetLevel: input.targetLevel,
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      sentences: draft.sentences.length,
      vocabulary: draft.vocabulary.length,
    },
  });

  revalidatePath("/secure-console-x7/articles");
  return {
    success: true,
    data: {
      id: article.id,
      slug: article.slug,
      vocabularyCount: draft.vocabulary.length,
      droppedVocabulary: draft.droppedVocabulary,
      preview: {
        titleEn: draft.titleEn,
        titleVi: draft.titleVi,
        excerptVi: draft.excerptVi,
        cefrLevel: input.targetLevel,
        thumbnailUrl: input.thumbnailUrl || null,
        sourceName: input.sourceName,
        categories: chosenCategories.map((c) => c.nameVi || c.nameEn),
        paragraphs: toParagraphs(draft.sentences),
        words: draft.vocabulary.map((v) => v.word),
      },
    },
  };
}

export type QueueArticleResult = ActionResult<{ jobId: string }> & {
  duplicateOf?: { id: string; slug: string; titleEn: string };
};

/**
 * Hands the article to the outside AI worker (Muse) through the job queue
 * instead of calling Gemini. The worker writes it on its own schedule; the
 * draft then shows up in listQueuedArticlesAction and the article list.
 */
export async function queueAiArticleAction(rawInput: unknown): Promise<QueueArticleResult> {
  const admin = await requireAdmin();
  if (!isArticleQueueEnabled()) {
    return {
      success: false,
      error: "Hàng đợi Muse chưa bật: cần STUDY_DATA_AI=queue và AI_WORKER_TOKEN trên máy chủ.",
    };
  }

  const parse = aiArticleRequestSchema.safeParse(rawInput);
  if (!parse.success) {
    return { success: false, error: "Dữ liệu đầu vào không hợp lệ", errors: parse.error.flatten().fieldErrors };
  }
  const input = parse.data;

  if (!input.allowDuplicate) {
    const existing = await findArticleFromSource(input.sourceUrl);
    if (existing) {
      return { success: false, error: `Đã có bài viết từ nguồn này: "${existing.titleEn}".`, duplicateOf: existing };
    }
  }
  // Two jobs for one link would make two drafts, whatever the admin confirmed.
  if (await findOpenArticleJob(input.sourceUrl)) {
    return { success: false, error: "Bài từ link này đang chờ Muse viết. Xem trạng thái ở danh sách bên dưới." };
  }

  const limit = await rateLimit(`ai-article:${admin.id}`, AI_GENERATIONS_PER_HOUR, 60 * 60);
  if (!limit.success) {
    return {
      success: false,
      error: `Bạn đã tạo ${AI_GENERATIONS_PER_HOUR} bài bằng AI trong một giờ qua. Vui lòng thử lại sau.`,
    };
  }

  const categories = await prisma.category.findMany({
    select: { slug: true, nameEn: true, description: true },
    orderBy: { orderIndex: "asc" },
  });
  const jobId = await enqueueArticleJob({ adminId: admin.id, request: input, categories });

  await logAudit({
    userId: admin.id,
    action: "ARTICLE_AI_QUEUED",
    entity: "AiJob",
    entityId: jobId,
    details: { sourceUrl: input.sourceUrl, targetLevel: input.targetLevel },
  });
  return { success: true, data: { jobId } };
}

/** The latest articles handed to Muse, with where each one stands. */
export async function listQueuedArticlesAction(): Promise<ActionResult<QueuedArticle[]>> {
  await requireAdmin();
  try {
    return { success: true, data: await listArticleJobs(20) };
  } catch (error) {
    console.error("Listing queued articles failed:", error);
    return { success: false, error: "Không đọc được danh sách bài đang chờ Muse." };
  }
}
