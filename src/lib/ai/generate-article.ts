import { FinishReason } from "@google/genai";
import {
  SYSTEM_PROMPT,
  aiArticleOutputSchema,
  buildUserPrompt,
  type AiArticleOutput,
  type GenerationRequest,
} from "@/lib/ai/bilingual-article";
import {
  AiGenerationError,
  DEFAULT_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  GEMINI_API_BASE_URL,
  generateGeminiJson,
  isAiConfigured,
  toResponseSchema,
} from "@/lib/ai/gemini";

export { AiGenerationError, DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODEL, GEMINI_API_BASE_URL, isAiConfigured };

/** How long the first model may take before the fallback gets its turn. Real runs took 74-89 s. */
export const FIRST_MODEL_TIMEOUT_MS = 120_000;
/**
 * Time for all models together. Stays below the page's maxDuration (300 s in
 * articles/generate/page.tsx), so there is time left to save the article, or to
 * show an error before the host cuts the request off.
 */
export const TOTAL_TIMEOUT_MS = 270_000;

export interface GenerationResult {
  output: AiArticleOutput;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

// JSON Schema sent as the response format; the answer is validated again
// with the same zod schema.
const responseJsonSchema = toResponseSchema(aiArticleOutputSchema);

const SAFETY_MESSAGE = "Gemini chặn nội dung này vì lý do an toàn. Hãy thử bài nguồn khác.";
const STOP_MESSAGES: Partial<Record<FinishReason, string>> = {
  [FinishReason.MAX_TOKENS]: "Bài nguồn quá dài nên câu trả lời bị cắt. Hãy rút gọn bài nguồn rồi thử lại.",
  [FinishReason.RECITATION]:
    "Gemini dừng vì câu trả lời quá giống văn bản có bản quyền. Hãy thêm ghi chú yêu cầu diễn đạt lại bằng lời mới rồi thử lại.",
  [FinishReason.SAFETY]: SAFETY_MESSAGE,
  [FinishReason.PROHIBITED_CONTENT]: SAFETY_MESSAGE,
  [FinishReason.BLOCKLIST]: SAFETY_MESSAGE,
};

/** Asks Gemini to adapt one source article into a levelled bilingual lesson. */
export async function generateBilingualArticle(req: GenerationRequest): Promise<GenerationResult> {
  const primary = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const result = await generateGeminiJson({
    models: [primary, FALLBACK_GEMINI_MODEL],
    systemInstruction: SYSTEM_PROMPT,
    contents: buildUserPrompt(req),
    schema: aiArticleOutputSchema,
    responseJsonSchema,
    maxOutputTokens: 32768,
    firstModelTimeoutMs: FIRST_MODEL_TIMEOUT_MS,
    totalTimeoutMs: TOTAL_TIMEOUT_MS,
    stopMessages: STOP_MESSAGES,
    timeoutMessage:
      "Gemini phản hồi quá chậm nên đã dừng chờ. Chưa có bài nào được lưu. Vui lòng thử lại sau ít phút hoặc rút gọn bài nguồn.",
    blockedMessage: "Gemini từ chối xử lý bài nguồn này. Hãy thử bài khác.",
  });

  return {
    output: result.data,
    model: result.model,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  };
}
