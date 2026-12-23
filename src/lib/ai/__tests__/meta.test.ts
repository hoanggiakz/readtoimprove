// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { z } from "zod/v4";
import { toResponseSchema } from "@/lib/ai/gemini";
import { DEFAULT_META_MODEL, META_API_BASE_URL, generateMetaJson, metaStudyModel } from "@/lib/ai/meta";

const KEY = "LLM_test_secret-value";
const schema = z.object({ words: z.array(z.string()) });

const request = (extra: Partial<Parameters<typeof generateMetaJson>[0]> = {}) =>
  generateMetaJson({
    model: "muse-ember-1.1",
    system: "system text",
    user: "user text",
    schema,
    responseJsonSchema: toResponseSchema(schema),
    schemaName: "word_list",
    maxCompletionTokens: 1000,
    reasoningEffort: "low",
    timeoutMs: 5_000,
    ...extra,
  });

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });

const completion = (content: string, finish_reason = "stop", extra: Record<string, unknown> = {}) =>
  json({
    model: "muse-ember-1.1",
    choices: [{ finish_reason, message: { role: "assistant", content, ...extra } }],
    usage: { prompt_tokens: 120, completion_tokens: 45 },
  });

const apiError = (status: number, message: string, headers: Record<string, string> = {}) =>
  json({ error: { message, type: "error", param: null, code: null } }, { status, headers });

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("MODEL_API_KEY", KEY);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("generateMetaJson", () => {
  it("asks Meta's chat completions for strict JSON and returns the checked answer", async () => {
    fetchMock.mockResolvedValue(completion('{"words":["solar","grid"]}'));

    const result = await request();

    expect(result).toEqual({ data: { words: ["solar", "grid"] }, model: "muse-ember-1.1", inputTokens: 120, outputTokens: 45 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${META_API_BASE_URL}/chat/completions`);
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: "muse-ember-1.1",
      messages: [
        { role: "system", content: "system text" },
        { role: "user", content: "user text" },
      ],
      response_format: { type: "json_schema", json_schema: { name: "word_list", strict: true } },
      max_completion_tokens: 1000,
      reasoning_effort: "low",
    });
    expect(body.response_format.json_schema.schema.additionalProperties).toBe(false);
    expect(body.safety_identifier).toMatch(/^.{1,64}$/);
    // Meta advises against these on Muse models.
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("stop");
  });

  it("needs MODEL_API_KEY and does not call Meta without it", async () => {
    vi.stubEnv("MODEL_API_KEY", " ");
    await expect(request()).rejects.toMatchObject({ kind: "config" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [401, "config", "MODEL_API_KEY"],
    [403, "config", "MODEL_API_KEY"],
    [402, "config", "hết credit"],
    [404, "config", "muse-ember-1.1"],
    [400, "config", "400"],
    [413, "output", "413"],
    [429, "quota", "429"],
    [500, "unavailable", "500"],
    [503, "unavailable", "503"],
    [504, "unavailable", "504"],
  ])("turns HTTP %i into a %s error", async (status, kind, text) => {
    fetchMock.mockResolvedValue(apiError(status, "details from Meta"));

    const error = await request().catch((e: unknown) => e);

    expect(error).toMatchObject({ name: "AiGenerationError", kind });
    expect((error as Error).message).toContain(text);
    expect((error as Error).message).not.toContain(KEY);
  });

  it("says how long to wait when Meta sends Retry-After", async () => {
    fetchMock.mockResolvedValue(apiError(429, "Rate limit", { "retry-after": "30" }));
    await expect(request()).rejects.toThrow("chờ 30 giây");
  });

  it("treats a network failure as Meta being unavailable", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(request()).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("stops waiting after the timeout", async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        })
    );
    await expect(request({ timeoutMs: 20 })).rejects.toMatchObject({ kind: "unavailable", message: expect.stringContaining("quá chậm") });
  });

  it.each([
    ["a cut-off answer", completion('{"words":["so', "length"), "bị cắt"],
    ["a refusal", completion("", "stop", { refusal: "I can't help with that." }), "từ chối"],
    ["a filtered answer", completion("", "content_filter"), "an toàn"],
    ["text that is not JSON", completion("Here are the words: solar"), "không đúng định dạng"],
    ["JSON of the wrong shape", completion('{"words":"solar"}'), "không đúng định dạng"],
  ])("rejects %s as an output error", async (_name, response, text) => {
    fetchMock.mockResolvedValue(response);
    await expect(request()).rejects.toMatchObject({ kind: "output", message: expect.stringContaining(text) });
  });
});

describe("metaStudyModel", () => {
  it("uses META_STUDY_MODEL when set, the default otherwise", () => {
    vi.stubEnv("META_STUDY_MODEL", " muse-spark-1.3 ");
    expect(metaStudyModel()).toBe("muse-spark-1.3");
    vi.stubEnv("META_STUDY_MODEL", "");
    expect(metaStudyModel()).toBe(DEFAULT_META_MODEL);
  });
});
