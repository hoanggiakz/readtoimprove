import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hasQueuedJob } from '@/lib/ai-jobs/sql';
import { toResponseSchema } from '@/lib/ai/gemini';
import { askStudyJson } from '@/lib/glossary/generate';
import {
  MIN_QUESTIONS,
  QUIZ_SYSTEM,
  QUIZ_VERSION,
  planQuiz,
  quizOutputSchema,
  quizPrompt,
  readQuizQuestions,
  type QuizOutput,
} from '@/lib/quiz/plan';

export const quizResponseSchema = toResponseSchema(quizOutputSchema);
export const QUIZ_SCHEMA_NAME = 'article_quiz';

/**
 * Hash of an article's English sentences and the prompt version its quiz was
 * asked with, to tell when the quiz is out of date. Same as the SQL in
 * findArticlesNeedingQuiz.
 */
export function quizHash(sentences: string[], version: number = QUIZ_VERSION): string {
  return createHash('sha256')
    .update(`quiz-v${version}\n${sentences.join('\n')}`)
    .digest('hex')
    .slice(0, 32);
}

type Db = Prisma.TransactionClient | typeof prisma;

function readSentences(db: Db, articleId: string) {
  return db.article.findUnique({
    where: { id: articleId },
    select: { sentences: { orderBy: { orderIndex: 'asc' }, select: { id: true, textEn: true } } },
  });
}

/** What the AI is asked for one article. Null when there is no such article or it has no sentence. */
export async function quizJobInput(articleId: string): Promise<string | null> {
  const article = await readSentences(prisma, articleId);
  if (!article || article.sentences.length === 0) return null;
  return quizPrompt(article.sentences.map((s) => s.textEn));
}

/** Published articles with no quiz, or one made from an older text or prompt. */
export async function findArticlesNeedingQuiz(limit: number, { skipQueued = false }: { skipQueued?: boolean } = {}): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH texts AS (
      SELECT s."articleId",
             left(encode(sha256(convert_to(
               ${`quiz-v${QUIZ_VERSION}\n`}::text || string_agg(s."textEn", E'\n' ORDER BY s."orderIndex"), 'UTF8')), 'hex'), 32) AS hash
      FROM "Sentence" s
      GROUP BY s."articleId"
    )
    SELECT a."id"
    FROM "Article" a
    JOIN texts t ON t."articleId" = a."id"
    LEFT JOIN "ArticleQuiz" q ON q."articleId" = a."id"
    WHERE a."status" = 'PUBLISHED'
      AND (q."id" IS NULL OR q."sourceHash" IS DISTINCT FROM t.hash)
      ${skipQueued ? Prisma.sql`AND NOT ${hasQueuedJob('QUIZ', Prisma.sql`a."id"`)}` : Prisma.empty}
    ORDER BY a."publishedAt" DESC NULLS LAST
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}

export type SaveQuizOutcome =
  | { status: 'not_found' }
  | { status: 'invalid'; message: string; dropped: string[] }
  | { status: 'saved'; questions: number; dropped: string[] };

/** Thrown by `beforeSave` to stop the save; nothing is written. */
export class QuizSaveAborted extends Error {}

/**
 * Saves an AI quiz against the article as it is now, replacing the one before.
 * Fewer than MIN_QUESTIONS good questions saves nothing. `beforeSave` runs
 * first in the same transaction (the queue closes its job there).
 */
export async function saveQuiz(
  articleId: string,
  output: QuizOutput,
  model: string,
  {
    beforeSave,
    version = QUIZ_VERSION,
  }: {
    beforeSave?: (tx: Prisma.TransactionClient) => Promise<void>;
    /** Prompt version the answer was asked with; an older one leaves the quiz out of date, to be asked again. */
    version?: number;
  } = {}
): Promise<SaveQuizOutcome> {
  return prisma.$transaction(
    async (tx) => {
      const article = await readSentences(tx, articleId);
      if (!article) return { status: 'not_found' as const };
      const plan = planQuiz(output, article.sentences);
      if (plan.questions.length < MIN_QUESTIONS) {
        return {
          status: 'invalid' as const,
          message: `Only ${plan.questions.length} question(s) hold up; at least ${MIN_QUESTIONS} are needed.`,
          dropped: plan.dropped,
        };
      }
      await beforeSave?.(tx);
      const data = {
        questions: plan.questions as unknown as Prisma.InputJsonValue,
        sourceHash: quizHash(
          article.sentences.map((s) => s.textEn),
          version
        ),
        model: model.slice(0, 100),
      };
      await tx.articleQuiz.upsert({ where: { articleId }, create: { articleId, ...data }, update: data });
      return { status: 'saved' as const, questions: plan.questions.length, dropped: plan.dropped };
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
}

/** Makes the quiz of one article now with the server's own AI (Meta or Gemini). */
export async function buildArticleQuiz(articleId: string): Promise<SaveQuizOutcome> {
  const input = await quizJobInput(articleId);
  if (!input) return { status: 'not_found' };
  const answer = await askStudyJson({
    system: QUIZ_SYSTEM,
    user: input,
    schema: quizOutputSchema,
    responseJsonSchema: quizResponseSchema,
    schemaName: QUIZ_SCHEMA_NAME,
  });
  return saveQuiz(articleId, answer.data, answer.model);
}

export interface QuizStatus {
  hasQuiz: boolean;
  /** The sentences changed since the quiz was made. */
  stale: boolean;
  questions: number;
  updatedAt: string | null;
}

export async function getQuizStatus(articleId: string): Promise<QuizStatus> {
  const article = await prisma.article.findUnique({
    where: { id: articleId },
    select: {
      sentences: { orderBy: { orderIndex: 'asc' }, select: { textEn: true } },
      quiz: { select: { questions: true, sourceHash: true, updatedAt: true } },
    },
  });
  const quiz = article?.quiz;
  if (!article || !quiz) return { hasQuiz: false, stale: false, questions: 0, updatedAt: null };
  return {
    hasQuiz: true,
    stale: quiz.sourceHash !== quizHash(article.sentences.map((s) => s.textEn)),
    questions: readQuizQuestions(quiz.questions).length,
    updatedAt: quiz.updatedAt.toISOString(),
  };
}
