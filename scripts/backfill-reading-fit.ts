/**
 * Fills ArticleGlossary.wordCount and ArticleLemma.count for glossaries saved
 * before reading fit existed. New glossaries get them in saveGlossary.
 *
 *   npx tsx scripts/backfill-reading-fit.ts
 *
 * Safe to run again: it only writes counts worked out from the current text.
 */
import "dotenv/config";
import { Prisma } from "@prisma/client";
import { createPrismaClient } from "../src/lib/prisma";
import { countWords, lemmaCount } from "../src/lib/reading-fit";

const prisma = createPrismaClient();

async function main() {
  const glossaries = await prisma.articleGlossary.findMany({ select: { articleId: true } });
  let lemmas = 0;
  for (const { articleId } of glossaries) {
    const article = await prisma.article.findUnique({
      where: { id: articleId },
      select: {
        slug: true,
        sentences: { orderBy: { orderIndex: "asc" }, select: { textEn: true } },
        lemmas: { select: { lemma: true, forms: true } },
      },
    });
    if (!article) continue;
    const words = countWords(article.sentences.map((s) => s.textEn));
    const lemmaNames = article.lemmas.map((l) => l.lemma);
    const counts = article.lemmas.map((l) => lemmaCount(l.forms, words.byKey));
    // One statement per article: a round trip per lemma is too slow from afar.
    await prisma.$transaction([
      prisma.articleGlossary.update({ where: { articleId }, data: { wordCount: words.total } }),
      prisma.$executeRaw(Prisma.sql`
        UPDATE "ArticleLemma" AS al SET count = v.count
        FROM unnest(${lemmaNames}::text[], ${counts}::int[]) AS v(lemma, count)
        WHERE al."articleId" = ${articleId} AND al.lemma = v.lemma
      `),
    ]);
    lemmas += article.lemmas.length;
    console.log(`${article.slug}: ${words.total} words, ${article.lemmas.length} lemmas`);
  }
  console.log(`Done: ${glossaries.length} glossaries, ${lemmas} lemmas.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
