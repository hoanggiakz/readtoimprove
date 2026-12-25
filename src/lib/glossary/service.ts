import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AiGenerationError, type AiErrorKind } from "@/lib/ai/gemini";
import { collectGlossaryKeys, isNameRunKey } from "@/lib/glossary/tokens";
import { hasQueuedJob } from "@/lib/ai-jobs/sql";
import { generateGlossary, generateLexemes, type LexemeDraft, type LexemeRequest } from "@/lib/glossary/generate";
import { hasWordPage, readEntries, type GlossaryEntries, type GlossaryEntry } from "@/lib/glossary/types";
import { countWords, lemmaCount } from "@/lib/reading-fit";

export { readEntries };

/**
 * Changes whenever the glossary keys of a text change for the same text (a new
 * tokenizer, name runs), so every glossary is checked again and only new keys
 * go to the AI. Version 1 had no prefix; 2 added digits in words and name runs;
 * 3 asks again for the words of names (see wordsToAskAgain); 4 splits currency
 * codes from amounts (VND21.49 -> VND).
 */
export const GLOSSARY_KEYS_VERSION = 4;

/** First version whose glossaries give the words of names their own meaning. */
const NAME_WORDS_VERSION = 3;

/**
 * Identifies the English text a glossary was made from, and how its keys were
 * found. Keep in step with the SQL in findArticlesNeedingGlossary.
 */
export function hashSentences(sentences: string[], version = GLOSSARY_KEYS_VERSION): string {
  return createHash("sha256")
    .update(`v${version}\n${sentences.join("\n")}`)
    .digest("hex")
    .slice(0, 32);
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
  const source = await loadGlossarySource(articleId);
  if (!source) throw new Error("Không tìm thấy bài viết.");

  const { sentences, keys } = source;
  const entries: GlossaryEntries = force ? {} : source.entries;
  const reused = Object.keys(entries).length;
  const toGenerate = keys.filter((k) => !entries[k]);

  let model = source.model;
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

  const { missing, lemmas } = await saveGlossary(articleId, sentences, keys, entries, model);

  return {
    words: keys.length,
    generated: Object.keys(entries).length - reused,
    reused,
    missing,
    lemmas,
    model,
    inputTokens,
    outputTokens,
    partialError,
    partialErrorKind,
  };
}

/**
 * Stores the glossary of an article and the lemmas it links to. `entries` must
 * hold only keys of `keys`; a glossary that misses some is marked unfinished.
 */
async function saveGlossary(
  articleId: string,
  sentences: string[],
  keys: string[],
  entries: GlossaryEntries,
  model: string
): Promise<{ missing: number; lemmas: number }> {
  const forms = lemmaForms(entries);
  const missing = keys.filter((k) => !entries[k]).length;
  const sourceHash = (missing > 0 ? PARTIAL_HASH_PREFIX : "") + hashSentences(sentences);
  const words = countWords(sentences);
  const wordCount = words.total;
  await prisma.$transaction([
    prisma.articleGlossary.upsert({
      where: { articleId },
      create: { articleId, entries: entries as unknown as Prisma.InputJsonValue, sourceHash, model, wordCount },
      update: { entries: entries as unknown as Prisma.InputJsonValue, sourceHash, model, wordCount },
    }),
    prisma.articleLemma.deleteMany({ where: { articleId } }),
    prisma.articleLemma.createMany({
      data: [...forms].map(([lemma, list]) => ({
        articleId,
        lemma,
        forms: list,
        count: lemmaCount(list, words.byKey),
      })),
    }),
  ]);
  return { missing, lemmas: forms.size };
}

/**
 * Words of the name runs, when the glossary was not made from this text by
 * NAME_WORDS_VERSION or later: an older version may have given a word the
 * meaning of the name it sits in ("to" -> "Tô (trong tên Tô Lâm)"), and an edit
 * may have moved it in or out of a name. Once saved by such a version, the
 * glossary keeps them.
 */
function wordsToAskAgain(keys: string[], storedHash: string | undefined, sentences: string[]): Set<string> {
  if (storedHash === undefined) return new Set();
  const hash = storedHash.replace(PARTIAL_HASH_PREFIX, "");
  for (let version = NAME_WORDS_VERSION; version <= GLOSSARY_KEYS_VERSION; version++) {
    if (hash === hashSentences(sentences, version)) return new Set();
  }
  return new Set(keys.filter(isNameRunKey).flatMap((run) => run.split(" ")));
}

/**
 * An article's English sentences, its glossary keys and the entries it already
 * has for them, less those that must be asked again.
 */
export async function loadGlossarySource(
  articleId: string
): Promise<{ sentences: string[]; keys: string[]; entries: GlossaryEntries; model: string } | null> {
  const article = await prisma.article.findUnique({
    where: { id: articleId },
    select: {
      sentences: { orderBy: { orderIndex: "asc" }, select: { textEn: true } },
      glossary: { select: { entries: true, model: true, sourceHash: true } },
    },
  });
  if (!article) return null;
  const sentences = article.sentences.map((s) => s.textEn);
  const keys = collectGlossaryKeys(sentences);
  const previous = readEntries(article.glossary?.entries);
  const askAgain = wordsToAskAgain(keys, article.glossary?.sourceHash, sentences);
  const entries: GlossaryEntries = {};
  for (const key of keys) {
    if (previous[key] && !askAgain.has(key)) entries[key] = previous[key];
  }
  return { sentences, keys, entries, model: article.glossary?.model ?? "" };
}

/**
 * Adds entries written outside this server (by a queue worker) to an article's
 * glossary, against the article as it is now: words the text no longer has
 * are dropped, and meanings it already has are kept, unless `replace` is set
 * (an admin asked for them again). Null when the article is gone.
 */
export async function saveGlossaryEntries(
  articleId: string,
  generated: GlossaryEntries,
  model: string,
  { replace = false }: { replace?: boolean } = {}
): Promise<{ words: number; added: number; missing: number; lemmas: number } | null> {
  const source = await loadGlossarySource(articleId);
  if (!source) return null;
  const { sentences, keys, entries } = source;
  let added = 0;
  for (const key of keys) {
    if ((replace || !entries[key]) && generated[key]) {
      entries[key] = generated[key];
      added++;
    }
  }
  const saved = await saveGlossary(articleId, sentences, keys, entries, added > 0 ? model : source.model || model);
  return { words: keys.length, added, ...saved };
}

/**
 * Published articles (scheduled ones included) whose glossary is missing,
 * unfinished or made from text that has since changed; newest first.
 * With `skipQueued`, articles the AI job queue already has are left out.
 */
export async function findArticlesNeedingGlossary(
  limit = 20,
  { skipQueued = false }: { skipQueued?: boolean } = {}
): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH texts AS (
      SELECT s."articleId",
             left(encode(sha256(convert_to(
               ${`v${GLOSSARY_KEYS_VERSION}\n`}::text || string_agg(s."textEn", E'\n' ORDER BY s."orderIndex"), 'UTF8')), 'hex'), 32) AS hash
      FROM "Sentence" s
      GROUP BY s."articleId"
    )
    SELECT a."id"
    FROM "Article" a
    JOIN texts t ON t."articleId" = a."id"
    LEFT JOIN "ArticleGlossary" g ON g."articleId" = a."id"
    WHERE a."status" = 'PUBLISHED'
      AND (g."id" IS NULL OR g."sourceHash" IS DISTINCT FROM t.hash)
      ${skipQueued ? Prisma.sql`AND NOT ${hasQueuedJob("GLOSSARY", Prisma.sql`a."id"`)}` : Prisma.empty}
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

/**
 * Lemmas of the article (or of all articles) that have no dictionary entry yet.
 * With `skipQueued`, lemmas the AI job queue already has are left out.
 */
export async function missingLexemeLemmas(
  articleId: string | null,
  limit?: number,
  { skipQueued = false }: { skipQueued?: boolean } = {}
): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ lemma: string }[]>`
    SELECT DISTINCT al."lemma"
    FROM "ArticleLemma" al
    LEFT JOIN "Lexeme" l ON l."lemma" = al."lemma"
    WHERE l."id" IS NULL ${articleId ? Prisma.sql`AND al."articleId" = ${articleId}` : Prisma.empty}
      ${skipQueued ? Prisma.sql`AND NOT ${hasQueuedJob("LEXEME", Prisma.sql`al."lemma"`)}` : Prisma.empty}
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
export async function seenSenses(lemmas: string[]): Promise<Map<string, Pick<GlossaryEntry, "pos" | "meaningVi">[]>> {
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

  const count = await saveLexemeDrafts(generated.drafts, generated.model);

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

/** Stores new dictionary entries; a lemma that got one in the meantime keeps it. Returns how many were added. */
export async function saveLexemeDrafts(drafts: LexemeDraft[], model: string): Promise<number> {
  if (drafts.length === 0) return 0;
  const { count } = await prisma.lexeme.createMany({
    data: drafts.map((d) => ({
      ...d,
      wordFamily: d.wordFamily as unknown as Prisma.InputJsonValue,
      collocations: d.collocations as unknown as Prisma.InputJsonValue,
      examples: d.examples as unknown as Prisma.InputJsonValue,
      model,
    })),
    skipDuplicates: true,
  });
  return count;
}
