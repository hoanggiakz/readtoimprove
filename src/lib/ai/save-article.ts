import { ArticleStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { vocabularyKindFromPos } from "@/lib/vocabulary-kind";
import type { AiTargetLevel, ArticleDraft } from "@/lib/ai/bilingual-article";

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

/** The parts of an AI article request that end up on the article itself. */
export interface ArticleSourceFields {
  sourceName: string;
  sourceUrl: string;
  targetLevel: AiTargetLevel;
  originalPublishedAt?: string | null;
  thumbnailUrl?: string | null;
  videoUrl?: string | null;
}

export interface CategoryRow {
  id: string;
  slug: string;
  nameEn: string;
  nameVi: string;
}

/** The URL as typed plus its variant with or without a trailing slash. */
export function sourceUrlVariants(url: string): string[] {
  const trimmed = url.trim();
  const bare = trimmed.replace(/\/+$/, "");
  return [...new Set([trimmed, bare, `${bare}/`])];
}

/** An article already made from this source link, if any. */
export function findArticleFromSource(sourceUrl: string) {
  return prisma.article.findFirst({
    where: { sourceUrl: { in: sourceUrlVariants(sourceUrl) } },
    select: { id: true, slug: true, titleEn: true },
    orderBy: { createdAt: "desc" },
  });
}

async function uniqueSlug(base: string): Promise<string> {
  for (let n = 1; n <= 50; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    const taken = await prisma.article.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** Thrown by a beforeCreate check that must stop the save without a retry. */
export class SaveAbortedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaveAbortedError";
  }
}

/**
 * Saves an AI article as a DRAFT with its sentences, Word Bank highlights and
 * categories. `beforeCreate` runs in the same transaction, so a check there
 * (such as closing the queue job) and the article stand or fall together.
 * A failed save is retried once: the AI answer is the expensive part.
 */
export async function saveArticleDraft({
  draft,
  source,
  categories,
  beforeCreate,
}: {
  draft: ArticleDraft;
  source: ArticleSourceFields;
  categories: CategoryRow[];
  beforeCreate?: (tx: Prisma.TransactionClient) => Promise<void>;
}): Promise<{ id: string; slug: string; chosenCategories: CategoryRow[] }> {
  const chosenCategories = categories.filter((c) => draft.categorySlugs.includes(c.slug));
  const categoryIds = chosenCategories.map((c) => c.id);

  const save = async () => {
    const slug = await uniqueSlug(draft.slugBase);
    return prisma.$transaction(
      async (tx) => {
        await beforeCreate?.(tx);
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
          const id = existing?.id ?? (await tx.vocabulary.create({ data: { ...v, kind: vocabularyKindFromPos(v.pos) }, select: { id: true } })).id;
          vocabIds.push(id);
        }

        return tx.article.create({
          data: {
            slug,
            titleEn: draft.titleEn,
            titleVi: draft.titleVi,
            excerptEn: draft.excerptEn,
            excerptVi: draft.excerptVi,
            sourceName: source.sourceName,
            sourceUrl: source.sourceUrl,
            originalPublishedAt: source.originalPublishedAt ? new Date(source.originalPublishedAt) : null,
            thumbnailUrl: source.thumbnailUrl || null,
            videoUrl: source.videoUrl || null,
            // The level the admin chose, not the AI's own estimate of its text.
            cefrLevel: source.targetLevel,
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

  let article;
  try {
    article = await save();
  } catch (firstError) {
    if (firstError instanceof SaveAbortedError) throw firstError;
    console.warn("Saving the AI article failed, retrying once:", firstError);
    article = await save();
  }
  return { ...article, chosenCategories };
}

/** The article's sentences joined into paragraphs, for the preview. */
export function toParagraphs(sentences: { textEn: string; textVi: string; startsParagraph: boolean }[]) {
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
