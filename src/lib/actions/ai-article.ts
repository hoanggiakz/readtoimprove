"use server";

import { revalidatePath } from "next/cache";
import { ArticleStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAdmin, logAudit } from "@/lib/security";
import { rateLimit } from "@/lib/rate-limit";
import { buildArticleDraft } from "@/lib/ai/bilingual-article";
import { AiGenerationError, generateBilingualArticle } from "@/lib/ai/generate-article";
import { fetchSourceArticle, SourceFetchError, type SourceArticle } from "@/lib/source-article";
import { aiArticleRequestSchema, sourceLinkSchema } from "@/validations/ai-article";
import type { ActionResult } from "@/lib/actions/admin";

const AI_GENERATIONS_PER_HOUR = 10;
const SOURCE_FETCHES_PER_HOUR = 40;

/** What the admin sees of a new draft before choosing to publish it. */
export interface AiArticlePreview {
  titleEn: string;
  titleVi: string;
  excerptVi: string;
  cefrLevel: string;
  thumbnailUrl: string | null;
  sourceName: string;
  categories: string[];
  paragraphs: { en: string; vi: string }[];
  words: string[];
}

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

/** The URL as typed plus its variant with or without a trailing slash. */
function sourceUrlVariants(url: string): string[] {
  const trimmed = url.trim();
  const bare = trimmed.replace(/\/+$/, "");
  return [...new Set([trimmed, bare, `${bare}/`])];
}

async function uniqueSlug(base: string): Promise<string> {
  for (let n = 1; n <= 50; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    const taken = await prisma.article.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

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
    const existing = await prisma.article.findFirst({
      where: { sourceUrl: { in: sourceUrlVariants(input.sourceUrl) } },
      select: { id: true, slug: true, titleEn: true },
      orderBy: { createdAt: "desc" },
    });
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

  const chosenCategories = categories.filter((c) => draft.categorySlugs.includes(c.slug));
  const categoryIds = chosenCategories.map((c) => c.id);

  const saveDraft = async () => {
    const slug = await uniqueSlug(draft.slugBase);
    return prisma.$transaction(
      async (tx) => {
        // Reuse an existing Word Bank entry when lemma and part of speech match.
        const vocabIds: string[] = [];
        for (const v of draft.vocabulary) {
          const existing = await tx.vocabulary.findFirst({
            where: {
              normalizedLemma: v.normalizedLemma,
              pos: v.pos ? { equals: v.pos, mode: "insensitive" } : null,
            },
            select: { id: true },
          });
          const id = existing?.id ?? (await tx.vocabulary.create({ data: v, select: { id: true } })).id;
          vocabIds.push(id);
        }

        return tx.article.create({
          data: {
            slug,
            titleEn: draft.titleEn,
            titleVi: draft.titleVi,
            excerptEn: draft.excerptEn,
            excerptVi: draft.excerptVi,
            sourceName: input.sourceName,
            sourceUrl: input.sourceUrl,
            originalPublishedAt: input.originalPublishedAt ? new Date(input.originalPublishedAt) : null,
            thumbnailUrl: input.thumbnailUrl || null,
            videoUrl: input.videoUrl || null,
            // The level the admin chose, not the AI's own estimate of its text.
            cefrLevel: input.targetLevel,
            status: ArticleStatus.DRAFT,
            readingTimeMinutes: draft.readingTimeMinutes,
            categories: { create: categoryIds.map((id) => ({ category: { connect: { id } } })) },
            sentences: {
              create: draft.sentences.map((s, orderIndex) => ({
                orderIndex,
                textEn: s.textEn,
                textVi: s.textVi,
                startsParagraph: s.startsParagraph,
                vocabularies: {
                  create: s.highlights.map((h) => ({
                    vocabularyId: vocabIds[h.vocabIndex],
                    startOffset: h.startOffset,
                    endOffset: h.endOffset,
                    highlightedText: h.highlightedText,
                  })),
                },
              })),
            },
          },
          select: { id: true, slug: true },
        });
      },
      { timeout: 30_000 }
    );
  };

  // The AI answer is the expensive part, so a failed save is retried once
  // (a transient database error or a slug taken in the meantime).
  let article;
  try {
    article = await saveDraft();
  } catch (firstError) {
    console.warn("Saving the AI article failed, retrying once:", firstError);
    try {
      article = await saveDraft();
    } catch (error) {
      console.error("Saving the AI article failed:", error);
      return {
        success: false,
        error: "AI đã soạn xong nhưng không lưu được vào cơ sở dữ liệu. Vui lòng thử lại sau ít phút.",
      };
    }
  }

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

function toParagraphs(sentences: { textEn: string; textVi: string; startsParagraph: boolean }[]) {
  const paragraphs: { en: string; vi: string }[] = [];
  for (const s of sentences) {
    const last = paragraphs.at(-1);
    if (!last || s.startsParagraph) {
      paragraphs.push({ en: s.textEn, vi: s.textVi });
    } else {
      last.en += ` ${s.textEn}`;
      last.vi += ` ${s.textVi}`;
    }
  }
  return paragraphs;
}
