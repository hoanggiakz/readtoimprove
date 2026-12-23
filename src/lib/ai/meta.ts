import type { z } from "zod/v4";
import { AiGenerationError, type AiErrorKind } from "@/lib/ai/gemini";

/**
 * Meta's Model API (Muse models), OpenAI-compatible chat completions. Fixed,
 * like Gemini's endpoint, so no environment variable can send article text
 * somewhere else.
 */
export const META_API_BASE_URL = "https://api.meta.ai/v1";
/** Model for glossaries and dictionary entries when META_STUDY_MODEL is not set. */
export const DEFAULT_META_MODEL = "muse-ember-1.1";

/**
 * Sent with every request, as Meta asks. The requests come from a scheduled
 * server job, not from a reader, so one fixed value names that job.
 */
const SAFETY_IDENTIFIER = "readtoimprove-study-data";

export function isMetaConfigured(): boolean {
  return Boolean(process.env.MODEL_API_KEY?.trim());
}

export function metaStudyModel(): string {
  return process.env.META_STUDY_MODEL?.trim() || DEFAULT_META_MODEL;
}

export type MetaReasoningEffort = "minimal" | "low" | "medium" | "high";

export interface MetaJsonRequest<T> {
  model: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  /** JSON Schema of `schema`, with every key required and no extra keys, as strict mode needs. */
  responseJsonSchema: Record<string, unknown>;
  /** Name of the schema in the request, letters and underscores. */
  schemaName: string;
  /** Includes the model's reasoning tokens. */
  maxCompletionTokens: number;
  reasoningEffort: MetaReasoningEffort;
  timeoutMs: number;
}

export interface MetaJsonResult<T> {
  data: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

interface ChatCompletion {
  model?: string;
  choices?: { finish_reason?: string | null; message?: { content?: string | null; refusal?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** The `error.message` of Meta's error body, cut short; it never holds the key. */
async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: unknown } };
    const message = typeof body.error?.message === "string" ? body.error.message : "";
    return message.replace(/\s+/g, " ").trim().slice(0, 300);
  } catch {
    return "";
  }
}

function retryAfterSeconds(response: Response): number | null {
  const value = Number(response.headers.get("retry-after"));
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}

/** Turns an HTTP error from Meta into an error the study-data job knows how to handle. */
async function toError(response: Response, model: string): Promise<AiGenerationError> {
  const status = response.status;
  const detail = await readErrorMessage(response);
  const suffix = detail ? `: ${detail}` : "";
  const wait = retryAfterSeconds(response);
  const waitNote = wait ? `, chờ ${wait} giây` : "";
  let kind: AiErrorKind;
  let message: string;
  if (status === 401 || status === 403) {
    kind = "config";
    message = `MODEL_API_KEY của Meta không hợp lệ hoặc không có quyền (${status})${suffix}`;
  } else if (status === 402) {
    kind = "config";
    message = `Tài khoản Meta Model API đã hết credit hoặc chưa bật thanh toán (402)${suffix}`;
  } else if (status === 404) {
    kind = "config";
    message = `Meta không có mô hình "${model}" (404)${suffix}`;
  } else if (status === 400) {
    kind = "config";
    message = `Meta từ chối yêu cầu (400)${suffix}`;
  } else if (status === 429) {
    kind = "quota";
    message = `Đã vượt giới hạn tốc độ của Meta Model API (429${waitNote}). Vui lòng thử lại sau.`;
  } else if (status === 413) {
    kind = "output";
    message = `Yêu cầu gửi Meta quá lớn (413)${suffix}`;
  } else if (status >= 500) {
    kind = "unavailable";
    message = `Meta Model API đang lỗi hoặc quá tải (${status}${waitNote}). Vui lòng thử lại sau.`;
  } else {
    kind = "output";
    message = `Lỗi từ Meta Model API (${status})${suffix}`;
  }
  return new AiGenerationError(message, kind);
}

/** Asks a Muse model for a JSON answer and checks it against a zod schema. Messages are for admins, in Vietnamese. */
export async function generateMetaJson<T>(req: MetaJsonRequest<T>): Promise<MetaJsonResult<T>> {
  const apiKey = process.env.MODEL_API_KEY?.trim();
  if (!apiKey) {
    throw new AiGenerationError("Chưa cấu hình MODEL_API_KEY (Meta Model API) trên máy chủ.", "config");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  let completion: ChatCompletion;
  try {
    const response = await fetch(`${META_API_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: req.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: req.schemaName, schema: req.responseJsonSchema, strict: true },
        },
        max_completion_tokens: req.maxCompletionTokens,
        reasoning_effort: req.reasoningEffort,
        safety_identifier: SAFETY_IDENTIFIER,
      }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) throw await toError(response, req.model);
    completion = (await response.json()) as ChatCompletion;
  } catch (error) {
    if (error instanceof AiGenerationError) throw error;
    if (controller.signal.aborted) {
      throw new AiGenerationError("Meta Model API phản hồi quá chậm nên đã dừng chờ. Vui lòng thử lại sau.", "unavailable");
    }
    // Network failure or an unreadable body: nothing a person needs to fix.
    throw new AiGenerationError("Không kết nối được tới Meta Model API. Vui lòng thử lại sau.", "unavailable");
  } finally {
    clearTimeout(timer);
  }

  const choice = completion.choices?.[0];
  if (choice?.message?.refusal) {
    throw new AiGenerationError("Mô hình Meta từ chối xử lý nội dung này.");
  }
  if (choice?.finish_reason === "length") {
    throw new AiGenerationError("Câu trả lời của Meta bị cắt giữa chừng. Vui lòng thử lại.");
  }
  if (choice?.finish_reason === "content_filter") {
    throw new AiGenerationError("Meta chặn nội dung này vì lý do an toàn.");
  }

  let parsed;
  try {
    parsed = req.schema.safeParse(JSON.parse(choice?.message?.content ?? ""));
  } catch {
    parsed = null;
  }
  if (!parsed?.success) {
    throw new AiGenerationError("AI trả về dữ liệu không đúng định dạng. Vui lòng thử lại.");
  }

  return {
    data: parsed.data,
    model: completion.model || req.model,
    inputTokens: completion.usage?.prompt_tokens ?? 0,
    outputTokens: completion.usage?.completion_tokens ?? 0,
  };
}
