-- AlterEnum
ALTER TYPE "AiJobKind" ADD VALUE 'LESSON';

-- CreateEnum
CREATE TYPE "VocabularyKind" AS ENUM ('WORD', 'PHRASAL_VERB', 'FIXED_EXPRESSION');

-- AlterTable
ALTER TABLE "Vocabulary" ADD COLUMN "kind" "VocabularyKind" NOT NULL DEFAULT 'WORD';

-- Existing items: the same rule as src/lib/vocabulary-kind.ts.
UPDATE "Vocabulary" SET "kind" = 'PHRASAL_VERB' WHERE lower(trim("pos")) = 'phrasal verb';
UPDATE "Vocabulary" SET "kind" = 'FIXED_EXPRESSION'
WHERE lower(trim("pos")) IN ('idiom', 'phrase', 'fixed expression', 'expression', 'prepositional phrase', 'verb phrase');

-- CreateIndex
CREATE INDEX "Vocabulary_kind_idx" ON "Vocabulary"("kind");

-- CreateTable
CREATE TABLE "ArticleLesson" (
    "id" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "grammar" JSONB NOT NULL,
    "phraseLinkIds" TEXT[],
    "sourceHash" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ArticleLesson_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ArticleLesson_articleId_key" ON "ArticleLesson"("articleId");

-- AddForeignKey
ALTER TABLE "ArticleLesson" ADD CONSTRAINT "ArticleLesson_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;
