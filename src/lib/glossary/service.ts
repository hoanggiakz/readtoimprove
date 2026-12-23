import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AiGenerationError, type AiErrorKind } from "@/lib/ai/gemini";
import { collectGlossaryKeys } from "@/lib/glossary/tokens";
import { generateGlossary, generateLexemes, type LexemeRequest } from "@/lib/glossary/generate";
import { hasWordPage, readEntries, type GlossaryEntries, type GlossaryEntry } from "@/lib/glossary/types";

export { readEntries };

/**
 * Identifies the English text a glossary was made from. Keep in step with the
 * SQL in findArticlesNeedingGlossary, which computes the same value.
 */
export function hashSentences(sentences: string[]): string {
  return createHash("sha256").update(sentences.join("\n")).digest("hex").slice(0, 32);
}

function errorKind(error: Error | undefined): AiErrorKind | undefined {
  if (!error) return undefined;
  return error instanceof AiGenerationError ? error.kind : "unavailable";
}

/**
 * Stored in front of the hash of a glossary that still misses some words, so
 * the background job sees it as unfinished and asks for the rest.
 */
export const PARTIAL_HASH_PREFIX = "partial:";

/** Lemmas with a word page, and the written forms each one has in the article. */
export function lemmaForms(entries: GlossaryEntries): Map<string, string[]> {
  const forms = new Map<string, string[]>();
  for (const [key, entry] of Object.entries(entries)) {
    if (!hasWordPage(entry)) continue;
    const list = forms.get(entry.lemma) ?? [];
    list.push(key);
    forms.set(entry.lemma, list);
  }
  return forms;
}

export interface GlossaryBuildResult {
  words: number;
  generated: number;
  reused: number;
  missing: number;
  lemmas: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Set when some batches failed; what did succeed is saved. */
  partialError?: string;
  partialErrorKind?: AiErrorKind;
}

/**
 * Makes (or brings up to date) the glossary of one article. Words that already
 * have an entry are kept unless `force` is set, so an edit only pays for new words.
 */
export async function buildArticleGlossary(
  articleId: string,
  { force = false, deadline }: { force?: boolean; deadline?: number } = {}
): Promise<GlossaryBuildResult> {
  const article = await prisma.article.findUnique({
    where: { id: articleId },
    select: {
      sentences: { orderBy: { orderIndex: "asc" }, select: { textEn: true } },
      glossary: { select: { entries: true, model: true } },
    },
  });
  if (!article) throw new Error("Không tìm thấy bài viết.");

  const sentences = article.sentences.map((s) => s.textEn);
  const keys = collectGlossaryKeys(sentences);
  const previous = force ? {} : readEntries(article.glossary?.entries);

  const entries: GlossaryEntries = {};
  for (const key of keys) {
    if (previous[key]) entries[key] = previous[key];
  }
  const reused = Object.keys(entries).length;
  const toGenerate = keys.filter((k) => !entries[k]);

  let model = article.glossary?.model ?? "";
  let inputTokens = 0;
  let outputTokens = 0;
  let partialError: string | undefined;
  let partialErrorKind: AiErrorKind | undefined;
  if (toGenerate.length > 0) {
    const generated = await generateGlossary(sentences, toGenerate, { deadline });
    Object.assign(entries, generated.entries);
    model = generated.model || model;
    inputTokens = generated.inputTokens;
    outputTokens = generated.outputTokens;
    partialError = generated.error?.message;
    partialErrorKind = errorKind(generated.error);
  }

  const forms = lemmaForms(entries);
  const missing = keys.filter((k) => !entries[k]).length;
  const sourceHash = (missing > 0 ? PARTIAL_HASH_PREFIX : "") + hashSentences(sentences);
  await prisma.$transaction([
    prisma.articleGlossary.upsert({
      where: { articleId },
      create: { articleId, entries: entries as unknown as Prisma.InputJsonValue, sourceHash, model },
      update: { entries: entries as unknown as Prisma.InputJsonValue, sourceHash, model },
    }),
    prisma.articleLemma.deleteMany({ where: { articleId } }),
    prisma.articleLemma.createMany({
      data: [...forms].map(([lemma, list]) => ({ articleId, lemma, forms: list })),
    }),
  ]);

  return {
    words: keys.length,
    generated: Object.keys(entries).length - reused,
    reused,
    missing,
    lemmas: forms.size,
    model,
    inputTokens,
    outputTokens,
    partialError,
    partialErrorKind,
  };
}

/**
 * Published articles (scheduled ones included) whose glossary is missing,
 * unfinished or made from text that has since changed; newest first.
 */
export async function findArticlesNeedingGlossary(limit = 20): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH texts AS (
      SELECT s."articleId",
             left(encode(sha256(convert_to(string_agg(s."textEn", E'\n' ORDER BY s."orderIndex"), 'UTF8')), 'hex'), 32) AS hash
      FROM "Sentence" s
      GROUP BY s."articleId"
    )
    SELECT a."id"
    FROM "Article" a
    JOIN texts t ON t."articleId" = a."id"
    LEFT JOIN "ArticleGlossary" g ON g."articleId" = a."id"
    WHERE a."status" = 'PUBLISHED'
      AND (g."id" IS NULL OR g."sourceHash" IS DISTINCT FROM t.hash)
    ORDER BY a."publishedAt" DESC NULLS LAST
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}

/** How many dictionary entries are still to write, over every article. */
export async function countAllMissingLexemes(): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(DISTINCT al."lemma") AS count
    FROM "ArticleLemma" al
    LEFT JOIN "Lexeme" l ON l."lemma" = al."lemma"
    WHERE l."id" IS NULL`;
  return Number(rows[0]?.count ?? 0);
}

export interface StudyDataStatus {
  hasGlossary: boolean;
  /** The sentences changed since the glossary was made. */
  stale: boolean;
  words: number;
  covered: number;
  lemmas: number;
  missingLexemes: number;
  updatedAt: string | null;
}

export async function getStudyDataStatus(articleId: string): Promise<StudyDataStatus> {
  const [article, missingLexemes] = await Promise.all([
    prisma.article.findUnique({
      where: { id: articleId },
      select: {
        sentences: { orderBy: { orderIndex: "asc" }, select: { textEn: true } },
        glossary: { select: { entries: true, sourceHash: true, updatedAt: true } },
        _count: { select: { lemmas: true } },
      },
    }),
    countMissingLexemes(articleId),
  ]);
  if (!article) throw new Error("Không tìm thấy bài viết.");

  const sentences = article.sentences.map((s) => s.textEn);
  const keys = collectGlossaryKeys(sentences);
  const entries = readEntries(article.glossary?.entries);
  return {
    hasGlossary: Boolean(article.glossary),
    stale:
      Boolean(article.glossary) &&
      article.glossary!.sourceHash.replace(PARTIAL_HASH_PREFIX, "") !== hashSentences(sentences),
    words: keys.length,
    covered: keys.filter((k) => entries[k]).length,
    lemmas: article._count.lemmas,
    missingLexemes,
    updatedAt: article.glossary?.updatedAt.toISOString() ?? null,
  };
}

/** Lemmas of the article (or of all articles) that have no dictionary entry yet. */
async function missingLexemeLemmas(articleId: string | null, limit?: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ lemma: string }[]>`
    SELECT DISTINCT al."lemma"
    FROM "ArticleLemma" al
    LEFT JOIN "Lexeme" l ON l."lemma" = al."lemma"
    WHERE l."id" IS NULL ${articleId ? Prisma.sql`AND al."articleId" = ${articleId}` : Prisma.empty}
    ORDER BY al."lemma"
    ${limit ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}`;
  return rows.map((r) => r.lemma);
}

async function countMissingLexemes(articleId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(DISTINCT al."lemma") AS count
    FROM "ArticleLemma" al
    LEFT JOIN "Lexeme" l ON l."lemma" = al."lemma"
    WHERE l."id" IS NULL AND al."articleId" = ${articleId}`;
  return Number(rows[0]?.count ?? 0);
}

/** The meanings a lemma has in the glossaries of the given articles. */
async function seenSenses(lemmas: string[]): Promise<Map<string, Pick<GlossaryEntry, "pos" | "meaningVi">[]>> {
  const rows = await prisma.articleLemma.findMany({
    where: { lemma: { in: lemmas } },
    select: { lemma: true, forms: true, article: { select: { glossary: { select: { entries: true } } } } },
    take: lemmas.length * 3,
  });
  const senses = new Map<string, Pick<GlossaryEntry, "pos" | "meaningVi">[]>();
  for (const row of rows) {
    const entries = readEntries(row.article.glossary?.entries);
    const list = senses.get(row.lemma) ?? [];
    for (const form of row.forms) {
      const entry = entries[form];
      if (entry && !list.some((s) => s.meaningVi === entry.meaningVi)) list.push({ pos: entry.pos, meaningVi: entry.meaningVi });
    }
    senses.set(row.lemma, list);
  }
  return senses;
}

export interface LexemeBatchResult {
  created: number;
  remaining: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  partialError?: string;
  partialErrorKind?: AiErrorKind;
}

/**
 * Writes dictionary entries for up to `limit` lemmas that do not have one yet:
 * those of one article, or of every article when articleId is null.
 */
export async function fillMissingLexemes(articleId: string | null, limit: number): Promise<LexemeBatchResult> {
  const lemmas = await missingLexemeLemmas(articleId, limit);
  if (lemmas.length === 0) return { created: 0, remaining: 0, model: "", inputTokens: 0, outputTokens: 0 };

  const senses = await seenSenses(lemmas);
  const requests: LexemeRequest[] = lemmas.map((lemma) => ({ lemma, seen: senses.get(lemma) ?? [] }));
  const generated = await generateLexemes(requests);

  const { count } = await prisma.lexeme.createMany({
    data: generated.drafts.map((d) => ({
      ...d,
      wordFamily: d.wordFamily as unknown as Prisma.InputJsonValue,
      collocations: d.collocations as unknown as Prisma.InputJsonValue,
      examples: d.examples as unknown as Prisma.InputJsonValue,
      model: generated.model,
    })),
    skipDuplicates: true,
  });

  const remaining = articleId ? await countMissingLexemes(articleId) : await countAllMissingLexemes();
  return {
    created: count,
    remaining,
    model: generated.model,
    inputTokens: generated.inputTokens,
    outputTokens: generated.outputTokens,
    partialError: generated.error?.message,
    partialErrorKind: errorKind(generated.error),
  };
}
