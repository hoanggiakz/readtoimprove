import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hasQueuedJob } from '@/lib/ai-jobs/sql';
import { toResponseSchema } from '@/lib/ai/gemini';
import { askStudyJson } from '@/lib/glossary/generate';
import {
  LESSON_SYSTEM,
  LESSON_VERSION,
  lessonOutputSchema,
  lessonPrompt,
  planLesson,
  readGrammarPoints,
  type LessonOutput,
  type LessonSentence,
} from '@/lib/lesson/plan';

export const lessonResponseSchema = toResponseSchema(lessonOutputSchema);
export const LESSON_SCHEMA_NAME = 'article_lesson';

const POS_OF_KIND = { PHRASAL_VERB: 'phrasal verb', FIXED_EXPRESSION: 'fixed expression' } as const;

/**
 * Hash of an article's English sentences and the prompt version its lesson
 * was asked with, to tell when the lesson is out of date. Same as the SQL in
 * findArticlesNeedingLesson.
 */
export function lessonHash(sentences: string[], version: number = LESSON_VERSION): string {
  return createHash('sha256')
    .update(`lesson-v${version}\n${sentences.join('\n')}`)
    .digest('hex')
    .slice(0, 32);
}

type Db = Prisma.TransactionClient | typeof prisma;

async function readSource(db: Db, articleId: string) {
  const article = await db.article.findUnique({
    where: { id: articleId },
    select: {
      sentences: {
        orderBy: { orderIndex: 'asc' },
        select: {
          id: true,
          textEn: true,
          vocabularies: {
            select: {
              id: true,
              vocabularyId: true,
              startOffset: true,
              endOffset: true,
              vocabulary: { select: { word: true, normalizedLemma: true } },
            },
          },
        },
      },
      lesson: { select: { phraseLinkIds: true } },
    },
  });
  if (!article) return null;
  // Phrases of the lesson before are replaced, so they do not count as taken.
  const previous = new Set(article.lesson?.phraseLinkIds ?? []);
  const known = new Set<string>();
  const previousVocabularyIds = new Set<string>();
  const sentences: LessonSentence[] = article.sentences.map((s) => {
    for (const v of s.vocabularies) if (previous.has(v.id)) previousVocabularyIds.add(v.vocabularyId);
    const kept = s.vocabularies.filter((v) => !previous.has(v.id));
    for (const v of kept) {
      known.add(v.vocabulary.normalizedLemma.toLowerCase());
      known.add(v.vocabulary.word.toLowerCase());
    }
    return { id: s.id, textEn: s.textEn, highlights: kept.map((v) => ({ startOffset: v.startOffset, endOffset: v.endOffset })) };
  });
  return { sentences, known: [...known], previousLinkIds: [...previous], previousVocabularyIds: [...previousVocabularyIds] };
}

/** What the AI is asked for one article. Null when there is no such article or it has no sentence. */
export async function lessonJobInput(articleId: string): Promise<string | null> {
  const source = await readSource(prisma, articleId);
  if (!source || source.sentences.length === 0) return null;
  return lessonPrompt(
    source.sentences.map((s) => s.textEn),
    source.known
  );
}

/** Published articles with no lesson, or one made from an older text. */
export async function findArticlesNeedingLesson(limit: number, { skipQueued = false }: { skipQueued?: boolean } = {}): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH texts AS (
      SELECT s."articleId",
             left(encode(sha256(convert_to(
               ${`lesson-v${LESSON_VERSION}\n`}::text || string_agg(s."textEn", E'\n' ORDER BY s."orderIndex"), 'UTF8')), 'hex'), 32) AS hash
      FROM "Sentence" s
      GROUP BY s."articleId"
    )
    SELECT a."id"
    FROM "Article" a
    JOIN texts t ON t."articleId" = a."id"
    LEFT JOIN "ArticleLesson" l ON l."articleId" = a."id"
    WHERE a."status" = 'PUBLISHED'
      AND (l."id" IS NULL OR l."sourceHash" IS DISTINCT FROM t.hash)
      ${skipQueued ? Prisma.sql`AND NOT ${hasQueuedJob('LESSON', Prisma.sql`a."id"`)}` : Prisma.empty}
    ORDER BY a."publishedAt" DESC NULLS LAST
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}

export type SaveLessonOutcome =
  | { status: 'not_found' }
  | { status: 'invalid'; message: string; dropped: string[] }
  | { status: 'saved'; grammar: number; phrases: number; dropped: string[] };

/** Thrown by `beforeSave` to stop the save; nothing is written. */
export class LessonSaveAborted extends Error {}

/**
 * Saves an AI lesson against the article as it is now: the grammar points
 * whose quote is in the text, and the phrases found in it, which replace the
 * ones the lesson added before. A phrase reuses a Word Bank item only when its
 * lemma, kind and meaning are the same: "turn to" a topic and "turn to"
 * begging are two items. Items the lesson made before that nothing uses any
 * more are deleted. `beforeSave` runs first in the same transaction (the
 * queue closes its job there).
 */
export async function saveLesson(
  articleId: string,
  output: LessonOutput,
  model: string,
  {
    beforeSave,
    version = LESSON_VERSION,
  }: {
    beforeSave?: (tx: Prisma.TransactionClient) => Promise<void>;
    /** Prompt version the answer was asked with; an older one leaves the lesson out of date, to be asked again. */
    version?: number;
  } = {}
): Promise<SaveLessonOutcome> {
  return prisma.$transaction(
    async (tx) => {
      const source = await readSource(tx, articleId);
      if (!source) return { status: 'not_found' as const };
      const plan = planLesson(output, source.sentences, source.known);
      if (plan.grammar.length === 0) {
        return { status: 'invalid' as const, message: 'No grammar point has a quote found in the article.', dropped: plan.dropped };
      }
      await beforeSave?.(tx);

      if (source.previousLinkIds.length > 0) {
        await tx.sentenceVocabulary.deleteMany({ where: { id: { in: source.previousLinkIds } } });
      }
      const linkIds: string[] = [];
      for (const phrase of plan.phrases) {
        const existing = await tx.vocabulary.findFirst({
          where: {
            normalizedLemma: phrase.lemma,
            kind: phrase.kind,
            meaningVi: { equals: phrase.meaningVi, mode: 'insensitive' },
          },
          select: { id: true },
        });
        const vocabularyId =
          existing?.id ??
          (
            await tx.vocabulary.create({
              data: {
                word: phrase.lemma,
                normalizedLemma: phrase.lemma,
                kind: phrase.kind,
                pos: POS_OF_KIND[phrase.kind],
                ipa: phrase.ipa,
                meaningVi: phrase.meaningVi,
                exampleEn: phrase.exampleEn,
                exampleVi: phrase.exampleVi,
                cefrLevel: phrase.cefrLevel,
              },
              select: { id: true },
            })
          ).id;
        const link = await tx.sentenceVocabulary.create({
          data: {
            sentenceId: phrase.sentenceId,
            vocabularyId,
            startOffset: phrase.startOffset,
            endOffset: phrase.endOffset,
            highlightedText: phrase.highlightedText,
          },
          select: { id: true },
        });
        linkIds.push(link.id);
      }

      if (source.previousVocabularyIds.length > 0) {
        // Phrases the lesson before added that no sentence and no reader's word list holds now.
        await tx.vocabulary.deleteMany({
          where: {
            id: { in: source.previousVocabularyIds },
            kind: { not: 'WORD' },
            sentenceInstances: { none: {} },
            userSaves: { none: {} },
          },
        });
      }

      const data = {
        grammar: plan.grammar as unknown as Prisma.InputJsonValue,
        phraseLinkIds: linkIds,
        sourceHash: lessonHash(
          source.sentences.map((s) => s.textEn),
          version
        ),
        model: model.slice(0, 100),
      };
      await tx.articleLesson.upsert({ where: { articleId }, create: { articleId, ...data }, update: data });
      return { status: 'saved' as const, grammar: plan.grammar.length, phrases: plan.phrases.length, dropped: plan.dropped };
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
}

/** Makes the lesson of one article now with the server's own AI (Meta or Gemini). */
export async function buildArticleLesson(articleId: string): Promise<SaveLessonOutcome> {
  const input = await lessonJobInput(articleId);
  if (!input) return { status: 'not_found' };
  const answer = await askStudyJson({
    system: LESSON_SYSTEM,
    user: input,
    schema: lessonOutputSchema,
    responseJsonSchema: lessonResponseSchema,
    schemaName: LESSON_SCHEMA_NAME,
  });
  return saveLesson(articleId, answer.data, answer.model);
}

export interface LessonStatus {
  hasLesson: boolean;
  /** The sentences changed since the lesson was made. */
  stale: boolean;
  grammar: number;
  phrases: number;
  updatedAt: string | null;
}

export async function getLessonStatus(articleId: string): Promise<LessonStatus> {
  const article = await prisma.article.findUnique({
    where: { id: articleId },
    select: {
      sentences: { orderBy: { orderIndex: 'asc' }, select: { textEn: true } },
      lesson: { select: { grammar: true, phraseLinkIds: true, sourceHash: true, updatedAt: true } },
    },
  });
  const lesson = article?.lesson;
  if (!article || !lesson) return { hasLesson: false, stale: false, grammar: 0, phrases: 0, updatedAt: null };
  return {
    hasLesson: true,
    stale: lesson.sourceHash !== lessonHash(article.sentences.map((s) => s.textEn)),
    grammar: readGrammarPoints(lesson.grammar).length,
    phrases: lesson.phraseLinkIds.length,
    updatedAt: lesson.updatedAt.toISOString(),
  };
}
