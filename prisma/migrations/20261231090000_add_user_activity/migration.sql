-- AlterTable
ALTER TABLE "User" ADD COLUMN     "lastActiveAt" TIMESTAMP(3),
ADD COLUMN     "lastLoginAt" TIMESTAMP(3),
ADD COLUMN     "lastLoginMethod" TEXT;

-- CreateTable
CREATE TABLE "UserDailyActivity" (
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "readingSeconds" INTEGER NOT NULL DEFAULT 0,
    "wordLookups" INTEGER NOT NULL DEFAULT 0,
    "wordPageViews" INTEGER NOT NULL DEFAULT 0,
    "readAloudPlays" INTEGER NOT NULL DEFAULT 0,
    "dictationChecks" INTEGER NOT NULL DEFAULT 0,
    "dictationCorrect" INTEGER NOT NULL DEFAULT 0,
    "shadowingRecordings" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserDailyActivity_pkey" PRIMARY KEY ("userId","day")
);

-- CreateTable
CREATE TABLE "UserArticleReadingTime" (
    "userId" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "seconds" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UserArticleReadingTime_pkey" PRIMARY KEY ("userId","articleId","day")
);

-- CreateIndex
CREATE INDEX "UserDailyActivity_day_idx" ON "UserDailyActivity"("day");

-- CreateIndex
CREATE INDEX "UserArticleReadingTime_articleId_idx" ON "UserArticleReadingTime"("articleId");

-- AddForeignKey
ALTER TABLE "UserDailyActivity" ADD CONSTRAINT "UserDailyActivity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserArticleReadingTime" ADD CONSTRAINT "UserArticleReadingTime_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserArticleReadingTime" ADD CONSTRAINT "UserArticleReadingTime_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;

