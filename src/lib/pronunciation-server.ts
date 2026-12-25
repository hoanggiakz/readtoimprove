import { FinishReason } from "@google/genai";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fastModels, generateGeminiJson, toResponseSchema } from "@/lib/ai/gemini";
import {
  normalizeAssessment,
  pronunciationAnswerSchema,
  pronunciationPrompt,
  PRONUNCIATION_SYSTEM,
  vietnamDay,
  type PronunciationAssessment,
} from "@/lib/pronunciation";

const responseJsonSchema = toResponseSchema(pronunciationAnswerSchema);

/**
 * Counts one use of `kind` today, unless `limit` were already used: then
 * nothing changes and `ok` is false. One statement, so two requests at once
 * cannot both take the last use.
 */
export async function claimDailyUse(
  userId: string,
  kind: string,
  limit: number,
  now = new Date()
): Promise<{ ok: boolean; used: number }> {
  const day = vietnamDay(now);
  const rows = await prisma.$queryRaw<{ count: number }[]>(Prisma.sql`
    INSERT INTO "UserDailyUsage" ("userId", "kind", "day", "count")
    VALUES (${userId}, ${kind}, ${day}::date, 1)
    ON CONFLICT ("userId", "kind", "day")
    DO UPDATE SET "count" = "UserDailyUsage"."count" + 1
    WHERE "UserDailyUsage"."count" < ${limit}
    RETURNING "count"
  `);
  return rows.length > 0 ? { ok: true, used: rows[0].count } : { ok: false, used: limit };
}

/** Gives back a use that did not get an answer (the AI failed). */
export async function refundDailyUse(userId: string, kind: string, now = new Date()): Promise<void> {
  const day = vietnamDay(now);
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "UserDailyUsage" SET "count" = GREATEST("count" - 1, 0)
    WHERE "userId" = ${userId} AND "kind" = ${kind} AND "day" = ${day}::date
  `);
}

export async function dailyUse(userId: string, kind: string, now = new Date()): Promise<number> {
  const day = vietnamDay(now);
  const rows = await prisma.$queryRaw<{ count: number }[]>(Prisma.sql`
    SELECT "count" FROM "UserDailyUsage"
    WHERE "userId" = ${userId} AND "kind" = ${kind} AND "day" = ${day}::date
  `);
  return rows[0]?.count ?? 0;
}

/**
 * Asks Gemini to score a recording of `sentence`. The audio goes to Gemini
 * only: it is not stored or logged.
 */
export async function scorePronunciation(
  sentence: string,
  audio: { data: Buffer; mimeType: string }
): Promise<PronunciationAssessment> {
  const result = await generateGeminiJson({
    models: fastModels(),
    systemInstruction: PRONUNCIATION_SYSTEM,
    contents: [
      { inlineData: { mimeType: audio.mimeType, data: audio.data.toString("base64") } },
      { text: pronunciationPrompt(sentence) },
    ],
    schema: pronunciationAnswerSchema,
    responseJsonSchema,
    maxOutputTokens: 4096,
    firstModelTimeoutMs: 15_000,
    totalTimeoutMs: 25_000,
    stopMessages: {
      [FinishReason.MAX_TOKENS]: "AI trả lời quá dài. Vui lòng thử lại.",
      [FinishReason.SAFETY]: "AI không chấm được bản ghi này.",
      [FinishReason.PROHIBITED_CONTENT]: "AI không chấm được bản ghi này.",
    },
    timeoutMessage: "AI chấm phát âm quá lâu. Vui lòng thử lại.",
    blockedMessage: "AI không chấm được bản ghi này.",
  });
  return normalizeAssessment(result.data, sentence);
}
