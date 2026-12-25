import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { coverageOf, fitBand, type ArticleFit, type FitLevel } from "@/lib/reading-fit";

interface FitRow {
  id: string;
  slug: string;
  titleEn: string;
  titleVi: string;
  cefrLevel: string;
  thumbnailUrl: string | null;
  readingTimeMinutes: number;
  wordCount: number;
  unknownTokens: number;
  newWords: number;
  completed: boolean;
}

/**
 * How much of each published article the reader already knows. A word (lemma)
 * counts as known when the reader marked it known, mastered it in the Word
 * Bank, or its dictionary level is at most `level`, unless it sits in the
 * Word Bank not yet mastered: then the reader is still learning it. Words with
 * no word page (function words, names) count as known.
 *
 * `userId` null: only the level is used (a signed-out reader). A lemma with
 * no dictionary entry yet, or no level in it, counts as unknown.
 */
export async function getArticleFits(userId: string | null, level: FitLevel): Promise<ArticleFit[]> {
  const uid = userId ?? "";
  const rows = await prisma.$queryRaw<FitRow[]>(Prisma.sql`
    WITH marked AS (
      SELECT lemma FROM "UserKnownWord" WHERE "userId" = ${uid}
    ),
    saved AS (
      SELECT lower(x.lemma) AS lemma, bool_or(x.mastered) AS mastered
      FROM (
        SELECT v."normalizedLemma" AS lemma, s."isMastered" AS mastered
        FROM "UserSavedVocabulary" s JOIN "Vocabulary" v ON v.id = s."vocabularyId"
        WHERE s."userId" = ${uid} AND v.kind = 'WORD'
        UNION ALL
        SELECT v.word, s."isMastered"
        FROM "UserSavedVocabulary" s JOIN "Vocabulary" v ON v.id = s."vocabularyId"
        WHERE s."userId" = ${uid} AND v.kind = 'WORD'
      ) x
      GROUP BY 1
    ),
    lemma_state AS (
      SELECT al."articleId", al.count,
        -- COALESCE: no dictionary entry (or no level) gives NULL, which must read as unknown.
        COALESCE(mk.lemma IS NOT NULL
          OR sv.mastered IS TRUE
          OR (sv.lemma IS NULL AND lx."cefrLevel" <= ${level}::text::"CefrLevel"), false) AS known
      FROM "ArticleLemma" al
      LEFT JOIN "Lexeme" lx ON lx.lemma = al.lemma
      LEFT JOIN marked mk ON mk.lemma = al.lemma
      LEFT JOIN saved sv ON sv.lemma = al.lemma
    )
    SELECT a.id, a.slug, a."titleEn", a."titleVi", a."cefrLevel"::text AS "cefrLevel", a."thumbnailUrl",
      a."readingTimeMinutes", g."wordCount",
      COALESCE(SUM(ls.count) FILTER (WHERE NOT ls.known), 0)::int AS "unknownTokens",
      COUNT(*) FILTER (WHERE NOT ls.known)::int AS "newWords",
      COALESCE(bool_or(rh.completed), false) AS completed
    FROM "Article" a
    JOIN "ArticleGlossary" g ON g."articleId" = a.id
    LEFT JOIN lemma_state ls ON ls."articleId" = a.id
    LEFT JOIN "ReadingHistory" rh ON rh."articleId" = a.id AND rh."userId" = ${uid}
    WHERE a.status = 'PUBLISHED' AND a."publishedAt" IS NOT NULL AND a."publishedAt" <= now()
      AND g."wordCount" > 0
    GROUP BY a.id, g."wordCount"
    ORDER BY a."publishedAt" DESC
  `);

  return rows.map((r) => {
    const coverage = coverageOf(r.wordCount, r.unknownTokens);
    return {
      articleId: r.id,
      slug: r.slug,
      titleEn: r.titleEn,
      titleVi: r.titleVi,
      cefrLevel: r.cefrLevel,
      thumbnailUrl: r.thumbnailUrl,
      readingTimeMinutes: r.readingTimeMinutes,
      coverage,
      band: fitBand(coverage),
      newWords: r.newWords,
      completed: r.completed,
    };
  });
}
