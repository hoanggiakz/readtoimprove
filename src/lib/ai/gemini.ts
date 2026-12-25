import { ApiError, FinishReason, GoogleGenAI, type Part } from "@google/genai";
import { z } from "zod/v4";
import { describeQuotaForAdmin, describeQuotaForLog, readQuotaDetails } from "@/lib/ai/gemini-quota";

/** Gemini model used when GEMINI_MODEL is not set. */
export const DEFAULT_GEMINI_MODEL = "gemini-helium";
/** Tried next when the first model is overloaded or too slow; also the model for short jobs. */
export const FALLBACK_GEMINI_MODEL = "gemini-3.8-flash";

/**
 * Google's own Gemini API endpoint. Passed explicitly so environment variables
 * such as GOOGLE_GEMINI_BASE_URL or GOOGLE_GENAI_USE_VERTEXAI cannot silently
 * send article text to a proxy or a different model.
 */
export const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com";

/** Server-side failures another model may not have: internal error, overloaded, deadline exceeded. */
const UNAVAILABLE_STATUSES = new Set([500, 503, 504]);

/**
 * - quota: the API key ran out of requests (429); waiting is the only fix
 * - config: the key or the model name is wrong, or no key is set
 * - unavailable: the models are overloaded or too slow right now
 * - output: the answer was blocked, cut off or not in the expected format
 */
export type AiErrorKind = "quota" | "config" | "unavailable" | "output";

export class AiGenerationError extends Error {
  constructor(
    message: string,
    readonly kind: AiErrorKind = "output"
  ) {
    super(message);
    this.name = "AiGenerationError";
  }
}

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

/** The JSON Schema Gemini is asked to follow, made from the zod schema that checks the answer. */
export function toResponseSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(schema) as Record<string, unknown>;
  return jsonSchema;
}

export interface GeminiJsonRequest<T> {
  /** Tried in order; the next one only when the previous is overloaded or too slow. */
  models: string[];
  systemInstruction: string;
  /** Text, or parts such as a recording (inlineData) next to the text. */
  contents: string | Part[];
  schema: z.ZodType<T>;
  /** Defaults to toResponseSchema(schema); pass a precomputed one to avoid rebuilding it. */
  responseJsonSchema?: Record<string, unknown>;
  maxOutputTokens: number;
  /** Time the first model gets before the next one takes over. */
  firstModelTimeoutMs: number;
  /** Time for all models together. */
  totalTimeoutMs: number;
  /** Messages for finish reasons that end the request with no usable answer. */
  stopMessages: Partial<Record<FinishReason, string>>;
  timeoutMessage: string;
  blockedMessage: string;
}

export interface GeminiJsonResult<T> {
  data: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** Asks Gemini for a JSON answer and checks it against a zod schema. Messages are for admins, in Vietnamese. */
export async function generateGeminiJson<T>(req: GeminiJsonRequest<T>): Promise<GeminiJsonResult<T>> {
  if (!isAiConfigured()) {
    throw new AiGenerationError("Chưa cấu hình GEMINI_API_KEY trên máy chủ.", "config");
  }

  const models = [...new Set(req.models)];
  const deadline = Date.now() + req.totalTimeoutMs;
  let response;
  let model = models[0];
  // Which quotas were hit, model by model, for the error message.
  const quotaNotes: string[] = [];
  for (const [attempt, candidate] of models.entries()) {
    model = candidate;
    const isLast = attempt === models.length - 1;
    const remaining = deadline - Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), isLast ? remaining : Math.min(req.firstModelTimeoutMs, remaining));
    try {
      response = await getClient().models.generateContent({
        model,
        contents: req.contents,
        config: {
          systemInstruction: req.systemInstruction,
          responseMimeType: "application/json",
          responseJsonSchema: req.responseJsonSchema ?? toResponseSchema(req.schema),
          maxOutputTokens: req.maxOutputTokens,
          abortSignal: controller.signal,
        },
      });
      break;
    } catch (error) {
      const timedOut = controller.signal.aborted;
      const status = error instanceof ApiError ? error.status : undefined;
      const unavailable = status !== undefined && UNAVAILABLE_STATUSES.has(status);
      if (status === 429) {
        const details = readQuotaDetails((error as ApiError).message);
        console.warn(`[gemini] ${describeQuotaForLog(model, details)}`);
        quotaNotes.push(describeQuotaForAdmin(model, details));
      }
      // Quotas are per model, so the next model may still have requests left.
      if ((timedOut || unavailable || status === 429) && !isLast) {
        console.warn(`Gemini model ${model} ${timedOut ? "timed out" : `failed (${status})`}; trying ${models[attempt + 1]}`);
        continue;
      }
      if (timedOut) throw new AiGenerationError(req.timeoutMessage, "unavailable");
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 400 || error.status === 401 || error.status === 403) {
        throw new AiGenerationError(`GEMINI_API_KEY hoặc tên mô hình "${model}" không hợp lệ: ${error.message}`, "config");
      }
      if (error.status === 429) {
        throw new AiGenerationError(
          `Đã vượt hạn mức Gemini API (${quotaNotes.join("; ")}). Vui lòng thử lại sau.`,
          "quota"
        );
      }
      if (unavailable) {
        throw new AiGenerationError("Các mô hình Gemini đang quá tải. Vui lòng thử lại sau ít phút.", "unavailable");
      }
      throw new AiGenerationError(`Lỗi từ Gemini API (${error.status}): ${error.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!response) {
    throw new AiGenerationError("Không nhận được phản hồi từ Gemini. Vui lòng thử lại.", "unavailable");
  }

  if (response.promptFeedback?.blockReason) {
    throw new AiGenerationError(req.blockedMessage);
  }
  const finishReason = response.candidates?.[0]?.finishReason;
  if (finishReason && req.stopMessages[finishReason]) {
    throw new AiGenerationError(req.stopMessages[finishReason]!);
  }

  let parsed;
  try {
    parsed = req.schema.safeParse(JSON.parse(response.text ?? ""));
  } catch {
    parsed = null;
  }
  if (!parsed?.success) {
    throw new AiGenerationError("AI trả về dữ liệu không đúng định dạng. Vui lòng thử lại.");
  }

  return {
    data: parsed.data,
    model: response.modelVersion ?? model,
    inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

/** Model for short structured jobs (glossaries, dictionary entries): fast first, the article model as backup. */
export function fastModels(): string[] {
  const fast = process.env.GEMINI_FAST_MODEL?.trim() || FALLBACK_GEMINI_MODEL;
  const main = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return [fast, main];
}
