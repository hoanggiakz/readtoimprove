-- AlterEnum
ALTER TYPE "AiJobKind" ADD VALUE 'AUDIO';

-- AlterTable
ALTER TABLE "Article" ADD COLUMN     "audioDuration" DOUBLE PRECISION,
ADD COLUMN     "audioHash" TEXT,
ADD COLUMN     "audioTimings" JSONB,
ADD COLUMN     "audioUrl" TEXT,
ADD COLUMN     "audioVoice" TEXT;
