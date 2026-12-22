-- CreateTable
CREATE TABLE "ArticleGlossary" (
    "id" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "entries" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ArticleGlossary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArticleLemma" (
    "articleId" TEXT NOT NULL,
    "lemma" TEXT NOT NULL,
    "forms" TEXT[],

    CONSTRAINT "ArticleLemma_pkey" PRIMARY KEY ("articleId","lemma")
);

-- CreateTable
CREATE TABLE "Lexeme" (
    "id" TEXT NOT NULL,
    "lemma" TEXT NOT NULL,
    "pos" TEXT,
    "ipa" TEXT,
    "cefrLevel" "CefrLevel",
    "meaningVi" TEXT NOT NULL,
    "definitionEn" TEXT,
    "synonyms" TEXT[],
    "antonyms" TEXT[],
    "wordFamily" JSONB NOT NULL,
    "collocations" JSONB NOT NULL,
    "examples" JSONB NOT NULL,
    "usageNoteVi" TEXT,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lexeme_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ArticleGlossary_articleId_key" ON "ArticleGlossary"("articleId");

-- CreateIndex
CREATE INDEX "ArticleLemma_lemma_idx" ON "ArticleLemma"("lemma");

-- CreateIndex
CREATE UNIQUE INDEX "Lexeme_lemma_key" ON "Lexeme"("lemma");

-- AddForeignKey
ALTER TABLE "ArticleGlossary" ADD CONSTRAINT "ArticleGlossary_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArticleLemma" ADD CONSTRAINT "ArticleLemma_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;

