-- AlterTable
ALTER TABLE "User" ADD COLUMN "vocabLevel" "CefrLevel";

-- AlterTable
ALTER TABLE "ArticleGlossary" ADD COLUMN "wordCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ArticleLemma" ADD COLUMN "count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "UserKnownWord" (
    "userId" TEXT NOT NULL,
    "lemma" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserKnownWord_pkey" PRIMARY KEY ("userId","lemma")
);

-- AddForeignKey
ALTER TABLE "UserKnownWord" ADD CONSTRAINT "UserKnownWord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "UserDailyUsage" (
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UserDailyUsage_pkey" PRIMARY KEY ("userId","kind","day")
);

-- AddForeignKey
ALTER TABLE "UserDailyUsage" ADD CONSTRAINT "UserDailyUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
