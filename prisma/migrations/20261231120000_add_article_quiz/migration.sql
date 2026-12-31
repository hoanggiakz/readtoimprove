-- AlterEnum
ALTER TYPE "AiJobKind" ADD VALUE 'QUIZ';

-- AlterTable
ALTER TABLE "UserDailyActivity" ADD COLUMN     "quizAnswers" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quizCorrect" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ArticleQuiz" (
    "id" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "questions" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ArticleQuiz_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ArticleQuiz_articleId_key" ON "ArticleQuiz"("articleId");

-- AddForeignKey
ALTER TABLE "ArticleQuiz" ADD CONSTRAINT "ArticleQuiz_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;

