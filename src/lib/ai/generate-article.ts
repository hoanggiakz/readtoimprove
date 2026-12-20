import { ApiError, FinishReason, GoogleGenAI } from "@google/genai";
import { z } from "zod/v4";
import {
  SYSTEM_PROMPT,
  aiArticleOutputSchema,
  buildUserPrompt,
  type AiArticleOutput,
  type GenerationRequest,
} from "@/lib/ai/bilingual-article";

/** Gemini model used when GEMINI_MODEL is not set. */
export const DEFAULT_GEMINI_MODEL = "gemini-helium";
/** Tried next when the first model is overloaded (HTTP 500/503). */
export const FALLBACK_GEMINI_MODEL = "gemini-3.8-flash";

export class AiGenerationError extends Error {}

export interface GenerationResult {
  output: AiArticleOutput;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Google's own Gemini API endpoint. Passed explicitly so environment variables
 * such as GOOGLE_GEMINI_BASE_URL or GOOGLE_GENAI_USE_VERTEXAI cannot silently
 * send article text to a proxy or a different model.
 */
export const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com";

let client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  client ??= new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    vertexai: false,
    httpOptions: { baseUrl: GEMINI_API_BASE_URL },
  });
  return client;
}

export function isAiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

// JSON Schema sent as the response format; the answer is validated again
// with the same zod schema below.
const { $schema: _ignored, ...responseJsonSchema } = z.toJSONSchema(aiArticleOutputSchema) as Record<string, unknown>;

const STOP_MESSAGES: Partial<Record<FinishReason, string>> = {
  [FinishReason.MAX_TOKENS]: "Bài nguồn quá dài nên câu trả lời bị cắt. Hãy rút gọn bài nguồn rồi thử lại.",
  [FinishReason.RECITATION]:
    "Gemini dừng vì câu trả lời quá giống văn bản có bản quyền. Hãy thêm ghi chú yêu cầu diễn đạt lại bằng lời mới rồi thử lại.",
  [FinishReason.SAFETY]: "Gemini chặn nội dung này vì lý do an toàn. Hãy thử bài nguồn khác.",
  [FinishReason.PROHIBITED_CONTENT]: "Gemini chặn nội dung này vì lý do an toàn. Hãy thử bài nguồn khác.",
  [FinishReason.BLOCKLIST]: "Gemini chặn nội dung này vì lý do an toàn. Hãy thử bài nguồn khác.",
};

/** Asks Gemini to adapt one source article into a levelled bilingual lesson. */
export async function generateBilingualArticle(req: GenerationRequest): Promise<GenerationResult> {
  if (!isAiConfigured()) {
    throw new AiGenerationError("Chưa cấu hình GEMINI_API_KEY trên máy chủ.");
  }

  const primary = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const models = primary === FALLBACK_GEMINI_MODEL ? [primary] : [primary, FALLBACK_GEMINI_MODEL];

  let response;
  let model = primary;
  for (const [attempt, candidate] of models.entries()) {
    model = candidate;
    try {
      response = await getClient().models.generateContent({
        model,
        contents: buildUserPrompt(req),
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseJsonSchema,
          maxOutputTokens: 32768,
        },
      });
      break;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const overloaded = error.status === 503 || error.status === 500;
      if (overloaded && attempt < models.length - 1) {
        console.warn(`Gemini model ${model} unavailable (${error.status}); retrying with ${models[attempt + 1]}`);
        continue;
      }
      if (error.status === 400 || error.status === 401 || error.status === 403) {
        throw new AiGenerationError(`GEMINI_API_KEY hoặc tên mô hình "${model}" không hợp lệ: ${error.message}`);
      }
      if (error.status === 429) {
        throw new AiGenerationError("Đã vượt hạn mức Gemini API (giới hạn tốc độ hoặc hạn mức miễn phí). Vui lòng thử lại sau.");
      }
      if (overloaded) {
        throw new AiGenerationError("Các mô hình Gemini đang quá tải. Vui lòng thử lại sau ít phút.");
      }
      throw new AiGenerationError(`Lỗi từ Gemini API (${error.status}): ${error.message}`);
    }
  }
  if (!response) {
    throw new AiGenerationError("Không nhận được phản hồi từ Gemini. Vui lòng thử lại.");
  }

  if (response.promptFeedback?.blockReason) {
    throw new AiGenerationError("Gemini từ chối xử lý bài nguồn này. Hãy thử bài khác.");
  }
  const finishReason = response.candidates?.[0]?.finishReason;
  if (finishReason && STOP_MESSAGES[finishReason]) {
    throw new AiGenerationError(STOP_MESSAGES[finishReason]!);
  }

  let parsed;
  try {
    parsed = aiArticleOutputSchema.safeParse(JSON.parse(response.text ?? ""));
  } catch {
    parsed = null;
  }
  if (!parsed?.success) {
    throw new AiGenerationError("AI trả về dữ liệu không đúng định dạng. Vui lòng thử lại.");
  }

  return {
    output: parsed.data,
    model: response.modelVersion ?? model,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
  };
}
