import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { getPublicArticleWhereClause } from "@/lib/articles";
import { AiGenerationError, isAiConfigured } from "@/lib/ai/gemini";
import {
  audioType,
  DAILY_PRONUNCIATION_LIMIT,
  MAX_AUDIO_BYTES,
  MIN_AUDIO_BYTES,
  PRONUNCIATION_USAGE_KIND,
  type PronunciationAssessment,
} from "@/lib/pronunciation";
import { claimDailyUse, dailyUse, refundDailyUse, scorePronunciation } from "@/lib/pronunciation-server";

export const dynamic = "force-dynamic";
// Gemini gets 25 seconds; the rest is for the upload and the database.
export const maxDuration = 40;

const NO_CACHE = { "Cache-Control": "private, no-store" };
const SENTENCE_ID = /^[a-z0-9]{10,40}$/i;
/** Room for the form fields around the recording. */
const MAX_BODY_BYTES = MAX_AUDIO_BYTES + 16_000;

export interface PronunciationUsageResponse {
  loggedIn: boolean;
  /** False when the server has no Gemini key: recording still works, scoring does not. */
  available: boolean;
  used: number;
  limit: number;
}

export interface PronunciationScoreResponse {
  assessment: PronunciationAssessment;
  used: number;
  limit: number;
}

function fail(status: number, error: string, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error, message, ...extra }, { status, headers: NO_CACHE });
}

/** How many AI scorings the signed-in learner has used today. */
export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;
  const body: PronunciationUsageResponse = {
    loggedIn: Boolean(userId),
    available: isAiConfigured(),
    used: userId ? await dailyUse(userId, PRONUNCIATION_USAGE_KIND).catch(() => 0) : 0,
    limit: DAILY_PRONUNCIATION_LIMIT,
  };
  return NextResponse.json(body, { headers: NO_CACHE });
}

/**
 * Scores a recording of one sentence of a published article. Form fields:
 * sentenceId, audio (a file). The recording is passed to Gemini and dropped:
 * it is never stored or logged. Signed-in learners only, DAILY_PRONUNCIATION_LIMIT a day.
 */
export async function POST(request: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return fail(401, "UNAUTHORIZED", "Vui lòng đăng nhập để được AI chấm phát âm.");
  if (!isAiConfigured()) return fail(503, "UNAVAILABLE", "Chức năng chấm phát âm chưa được bật trên máy chủ.");

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return fail(413, "TOO_LARGE", "Bản ghi quá dài. Hãy ghi lại ngắn hơn 30 giây.");

  if (!(await rateLimit(`pronunciation-burst:${userId}`, 8, 60)).success) {
    return fail(429, "RATE_LIMITED", "Bạn gửi hơi nhanh. Hãy đợi một phút rồi thử lại.");
  }

  const form = await request.formData().catch(() => null);
  const sentenceId = form?.get("sentenceId");
  const audio = form?.get("audio");
  if (typeof sentenceId !== "string" || !SENTENCE_ID.test(sentenceId) || !(audio instanceof Blob)) {
    return fail(400, "INVALID_INPUT", "Dữ liệu gửi lên không hợp lệ.");
  }
  const mimeType = audioType(audio.type);
  if (!mimeType) return fail(415, "UNSUPPORTED_AUDIO", "Định dạng bản ghi không được hỗ trợ.");
  if (audio.size > MAX_AUDIO_BYTES) return fail(413, "TOO_LARGE", "Bản ghi quá dài. Hãy ghi lại ngắn hơn 30 giây.");
  if (audio.size < MIN_AUDIO_BYTES) return fail(400, "TOO_SHORT", "Bản ghi quá ngắn. Hãy đọc cả câu rồi gửi lại.");

  const sentence = await prisma.sentence.findFirst({
    where: { id: sentenceId, article: getPublicArticleWhereClause() },
    select: { textEn: true },
  });
  if (!sentence) return fail(404, "NOT_FOUND", "Không tìm thấy câu này.");

  const claim = await claimDailyUse(userId, PRONUNCIATION_USAGE_KIND, DAILY_PRONUNCIATION_LIMIT);
  if (!claim.ok) {
    return fail(
      429,
      "DAILY_LIMIT",
      `Bạn đã dùng hết ${DAILY_PRONUNCIATION_LIMIT} lượt chấm hôm nay. Vẫn ghi âm và nghe lại được; lượt chấm mới có lại sau 0 giờ.`,
      { used: claim.used, limit: DAILY_PRONUNCIATION_LIMIT }
    );
  }

  try {
    const data = Buffer.from(await audio.arrayBuffer());
    const assessment = await scorePronunciation(sentence.textEn, { data, mimeType });
    const body: PronunciationScoreResponse = { assessment, used: claim.used, limit: DAILY_PRONUNCIATION_LIMIT };
    return NextResponse.json(body, { headers: NO_CACHE });
  } catch (error) {
    // The learner did nothing wrong: the use is given back.
    await refundDailyUse(userId, PRONUNCIATION_USAGE_KIND).catch(() => undefined);
    const kind = error instanceof AiGenerationError ? error.kind : null;
    console.error("pronunciation scoring failed:", kind ?? "unknown", error instanceof Error ? error.message : "");
    if (kind === "output") return fail(502, "AI_OUTPUT", (error as Error).message);
    return fail(503, "AI_UNAVAILABLE", "AI chấm phát âm đang bận. Vui lòng thử lại sau ít phút.");
  }
}
