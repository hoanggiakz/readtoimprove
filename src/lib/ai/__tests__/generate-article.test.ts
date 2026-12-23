// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockGenerateContent, clientOptions } = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
  clientOptions: [] as unknown[],
}));

vi.mock("@google/genai", async (importActual) => {
  const actual = await importActual<typeof import("@google/genai")>();
  return {
    ...actual,
    GoogleGenAI: class {
      models = { generateContent: mockGenerateContent };
      constructor(options: unknown) {
        clientOptions.push(options);
      }
    },
  };
});

import { ApiError, FinishReason } from "@google/genai";
import {
  AiGenerationError,
  DEFAULT_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  FIRST_MODEL_TIMEOUT_MS,
  GEMINI_API_BASE_URL,
  TOTAL_TIMEOUT_MS,
  generateBilingualArticle,
} from "@/lib/ai/generate-article";

const request = {
  sourceName: "VnExpress International",
  sourceUrl: "https://e.vnexpress.net/news/x",
  sourceText: "Source body",
  targetLevel: "B2" as const,
  categories: [],
};

const validOutput = {
  titleEn: "Title here",
  titleVi: "Tiêu đề",
  excerptEn: "Excerpt.",
  excerptVi: "Tóm tắt.",
  cefrLevel: "B2",
  categorySlugs: [],
  sentences: [{ textEn: "One sentence.", textVi: "Một câu.", startsParagraph: true }],
  vocabulary: [],
};

function reply(overrides: Record<string, unknown> = {}) {
  return {
    text: JSON.stringify(validOutput),
    candidates: [{ finishReason: FinishReason.STOP }],
    usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 3400 },
    modelVersion: "gemini-helium",
    ...overrides,
  };
}

describe("generateBilingualArticle (Gemini)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GEMINI_MODEL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("requests JSON that follows the article schema and returns the parsed answer", async () => {
    mockGenerateContent.mockResolvedValue(reply());

    const result = await generateBilingualArticle(request);

    const args = mockGenerateContent.mock.calls[0][0];
    expect(args.model).toBe(DEFAULT_GEMINI_MODEL);
    expect(args.config.responseMimeType).toBe("application/json");
    expect(args.config.responseJsonSchema).not.toHaveProperty("$schema");
    expect(args.config.responseJsonSchema.required).toContain("sentences");
    expect(args.contents).toContain("<source_article>");
    expect(result).toMatchObject({ model: "gemini-helium", inputTokens: 1200, outputTokens: 3400 });
    expect(result.output.sentences).toHaveLength(1);
  });

  it("always talks to Google's endpoint, even when GOOGLE_GEMINI_BASE_URL points at a proxy", async () => {
    vi.stubEnv("GOOGLE_GEMINI_BASE_URL", "http://127.0.0.1:24180");
    mockGenerateContent.mockResolvedValue(reply());

    await generateBilingualArticle(request);

    expect(GEMINI_API_BASE_URL).toBe("https://generativelanguage.googleapis.com");
    expect(clientOptions[0]).toMatchObject({
      apiKey: "test-key",
      vertexai: false,
      httpOptions: { baseUrl: GEMINI_API_BASE_URL },
    });
  });

  it("uses GEMINI_MODEL when it is set", async () => {
    vi.stubEnv("GEMINI_MODEL", "gemini-3.5-flash-lite");
    mockGenerateContent.mockResolvedValue(reply());
    await generateBilingualArticle(request);
    expect(mockGenerateContent.mock.calls[0][0].model).toBe("gemini-3.5-flash-lite");
  });

  it("refuses to run without an API key", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    await expect(generateBilingualArticle(request)).rejects.toThrow(/GEMINI_API_KEY/);
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it.each([FinishReason.RECITATION, FinishReason.MAX_TOKENS, FinishReason.SAFETY])(
    "explains a %s stop instead of saving a broken article",
    async (finishReason) => {
      mockGenerateContent.mockResolvedValue(reply({ candidates: [{ finishReason }] }));
      await expect(generateBilingualArticle(request)).rejects.toBeInstanceOf(AiGenerationError);
    }
  );

  it("rejects an answer that does not match the schema", async () => {
    mockGenerateContent.mockResolvedValue(reply({ text: JSON.stringify({ titleEn: "only a title" }) }));
    await expect(generateBilingualArticle(request)).rejects.toThrow(/định dạng/);
  });

  it("falls back to the second model when the first is overloaded", async () => {
    mockGenerateContent
      .mockRejectedValueOnce(new ApiError({ message: "high demand", status: 503 }))
      .mockResolvedValueOnce(reply({ modelVersion: FALLBACK_GEMINI_MODEL }));

    const result = await generateBilingualArticle(request);

    expect(mockGenerateContent.mock.calls.map((c) => c[0].model)).toEqual([DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODEL]);
    expect(result.model).toBe(FALLBACK_GEMINI_MODEL);
  });

  it("reports overload when every model is busy", async () => {
    mockGenerateContent.mockRejectedValue(new ApiError({ message: "high demand", status: 503 }));
    await expect(generateBilingualArticle(request)).rejects.toThrow(/quá tải/);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });

  describe("when a model does not answer in time", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    /** Like the SDK: stays pending until the request is aborted. */
    const hang = ({ config }: { config: { abortSignal: AbortSignal } }) =>
      new Promise((_, reject) => config.abortSignal.addEventListener("abort", () => reject(new Error("aborted"))));

    it("moves on to the fallback model after the first model's share of the time", async () => {
      mockGenerateContent.mockImplementationOnce(hang).mockResolvedValueOnce(reply({ modelVersion: FALLBACK_GEMINI_MODEL }));
      const result = generateBilingualArticle(request);

      await vi.advanceTimersByTimeAsync(FIRST_MODEL_TIMEOUT_MS - 1);
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);

      expect((await result).model).toBe(FALLBACK_GEMINI_MODEL);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("gives up with a clear message once the total time is used", async () => {
      mockGenerateContent.mockImplementation(hang);
      const settled = vi.fn();
      const result = generateBilingualArticle(request).catch((error) => (settled(), error));

      await vi.advanceTimersByTimeAsync(TOTAL_TIMEOUT_MS - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      const error = await result;
      expect(error).toBeInstanceOf(AiGenerationError);
      expect(error.message).toMatch(/quá chậm/);
    });

    it("gives a single configured model the whole time", async () => {
      vi.stubEnv("GEMINI_MODEL", FALLBACK_GEMINI_MODEL);
      mockGenerateContent.mockImplementation(hang);
      const result = generateBilingualArticle(request).catch((error) => error);
      await vi.advanceTimersByTimeAsync(TOTAL_TIMEOUT_MS - 1);
      expect(mockGenerateContent.mock.calls[0][0].config.abortSignal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await result).message).toMatch(/quá chậm/);
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    });
  });

  it("stops before the page's own time limit", async () => {
    const page = await readFile("src/app/secure-console-x7/articles/generate/page.tsx", "utf8");
    const maxDuration = Number(page.match(/maxDuration = (\d+)/)?.[1]);
    expect(TOTAL_TIMEOUT_MS / 1000).toBeLessThanOrEqual(maxDuration - 30);
  });

  it("does not retry on an invalid key", async () => {
    mockGenerateContent.mockRejectedValue(new ApiError({ message: "API key not valid", status: 400 }));
    await expect(generateBilingualArticle(request)).rejects.toThrow(/GEMINI_API_KEY/);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it("turns a quota error into a readable message", async () => {
    mockGenerateContent.mockRejectedValue(new ApiError({ message: "Resource exhausted", status: 429 }));
    await expect(generateBilingualArticle(request)).rejects.toThrow(/hạn mức/);
  });

  it("names the quota each model hit, in the log and in the message", async () => {
    const quota = (model: string, perDay: boolean) =>
      new ApiError({
        status: 429,
        message: JSON.stringify({
          error: {
            code: 429,
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                violations: [
                  {
                    quotaId: perDay ? "GenerateRequestsPerDayPerProjectPerModel-FreeTier" : "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
                    quotaValue: perDay ? "50" : "10",
                    quotaDimensions: { model },
                  },
                ],
              },
              { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "21s" },
            ],
          },
        }),
      });
    mockGenerateContent
      .mockRejectedValueOnce(quota(DEFAULT_GEMINI_MODEL, false))
      .mockRejectedValueOnce(quota(FALLBACK_GEMINI_MODEL, true));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const error = await generateBilingualArticle(request).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AiGenerationError);
    expect((error as Error).message).toBe(
      `Đã vượt hạn mức Gemini API (${DEFAULT_GEMINI_MODEL}: hạn mức theo phút 10 request, chờ 21 giây; ` +
        `${FALLBACK_GEMINI_MODEL}: hạn mức theo ngày 50 request, chờ 21 giây). Vui lòng thử lại sau.`
    );
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toContain(
      `[gemini] 429 from ${FALLBACK_GEMINI_MODEL}: GenerateRequestsPerDayPerProjectPerModel-FreeTier=50 [${FALLBACK_GEMINI_MODEL}]; retry in 21s`
    );
    warn.mockRestore();
  });

  it("tries the other model when the first one's quota is used up, since quotas are per model", async () => {
    mockGenerateContent
      .mockRejectedValueOnce(new ApiError({ message: "Resource exhausted", status: 429 }))
      .mockResolvedValueOnce(reply({ modelVersion: FALLBACK_GEMINI_MODEL }));

    const result = await generateBilingualArticle(request);

    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(result.model).toBe(FALLBACK_GEMINI_MODEL);
  });

  it.each([
    [429, "quota"],
    [403, "config"],
    [503, "unavailable"],
  ])("labels a %i error as %s, so background jobs know whether to stop", async (status, kind) => {
    mockGenerateContent.mockRejectedValue(new ApiError({ message: "x", status }));
    await expect(generateBilingualArticle(request)).rejects.toMatchObject({ kind });
  });
});
