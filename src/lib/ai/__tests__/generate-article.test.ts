// @vitest-environment node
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
  GEMINI_API_BASE_URL,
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

  it("does not retry on an invalid key", async () => {
    mockGenerateContent.mockRejectedValue(new ApiError({ message: "API key not valid", status: 400 }));
    await expect(generateBilingualArticle(request)).rejects.toThrow(/GEMINI_API_KEY/);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it("turns a quota error into a readable message", async () => {
    mockGenerateContent.mockRejectedValue(new ApiError({ message: "Resource exhausted", status: 429 }));
    await expect(generateBilingualArticle(request)).rejects.toThrow(/hạn mức/);
  });
});
