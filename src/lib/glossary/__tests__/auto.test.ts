// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockService, mockAfter, mockRevalidate } = vi.hoisted(() => ({
  mockService: {
    buildArticleGlossary: vi.fn(),
    fillMissingLexemes: vi.fn(),
    findArticlesNeedingGlossary: vi.fn(),
    countAllMissingLexemes: vi.fn(),
  },
  mockAfter: vi.fn(),
  mockRevalidate: vi.fn(),
}));
vi.mock("@/lib/glossary/service", () => mockService);
vi.mock("@/lib/public-cache", () => ({ revalidatePublicContent: mockRevalidate }));
vi.mock("next/server", () => ({ after: mockAfter }));

import { queueStudyData, runStudyDataJob } from "@/lib/glossary/auto";
import { AiGenerationError } from "@/lib/ai/gemini";

const built = (words = 10, missing = 0, extra = {}) => ({ words, missing, generated: words - missing, reused: 0, lemmas: 3, ...extra });
const later = () => Date.now() + 10 * 60_000;
const quiet = () => {};

beforeEach(() => {
  vi.clearAllMocks();
  mockService.findArticlesNeedingGlossary.mockResolvedValue([]);
  mockService.countAllMissingLexemes.mockResolvedValue(0);
  mockService.buildArticleGlossary.mockResolvedValue(built());
  mockService.fillMissingLexemes.mockResolvedValue({ created: 0, remaining: 0 });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("runStudyDataJob", () => {
  it("calls no AI in queue mode and only reports what is left", async () => {
    vi.stubEnv("STUDY_DATA_AI", "queue");
    mockService.findArticlesNeedingGlossary.mockResolvedValue(["a", "b"]);
    mockService.countAllMissingLexemes.mockResolvedValue(7);

    const result = await runStudyDataJob({ deadline: later(), log: quiet });

    expect(mockService.buildArticleGlossary).not.toHaveBeenCalled();
    expect(mockService.fillMissingLexemes).not.toHaveBeenCalled();
    expect(result).toMatchObject({ stoppedBy: "done", articlesLeft: 2, lexemesLeft: 7 });
  });

  it("makes the missing glossaries, then the dictionary entries, and refreshes the public pages", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValueOnce(["new", "old"]).mockResolvedValue([]);
    mockService.fillMissingLexemes
      .mockResolvedValueOnce({ created: 36, remaining: 10 })
      .mockResolvedValueOnce({ created: 10, remaining: 0 });

    const result = await runStudyDataJob({ deadline: later(), log: quiet });

    expect(mockService.buildArticleGlossary.mock.calls.map((c) => c[0])).toEqual(["new", "old"]);
    expect(mockService.fillMissingLexemes).toHaveBeenCalledTimes(2);
    expect(mockService.fillMissingLexemes).toHaveBeenCalledWith(null, 36);
    expect(result).toMatchObject({ lexemesCreated: 46, stoppedBy: "done", articlesLeft: 0, lexemesLeft: 0 });
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("puts the article that was just published first", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValueOnce(["a", "b", "published"]).mockResolvedValue([]);
    await runStudyDataJob({ deadline: later(), articleId: "published", log: quiet });
    expect(mockService.buildArticleGlossary.mock.calls.map((c) => c[0])).toEqual(["published", "a", "b"]);
  });

  it("stops at once when the Gemini quota is used up, leaving the rest for the next run", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValueOnce(["a", "b"]).mockResolvedValue(["a", "b"]);
    mockService.buildArticleGlossary.mockRejectedValueOnce(new AiGenerationError("hết hạn mức", "quota"));

    const result = await runStudyDataJob({ deadline: later(), log: quiet });

    expect(mockService.buildArticleGlossary).toHaveBeenCalledTimes(1);
    expect(mockService.fillMissingLexemes).not.toHaveBeenCalled();
    expect(result).toMatchObject({ stoppedBy: "quota", message: "hết hạn mức", articlesLeft: 2 });
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it("also stops when only some batches hit the quota, after keeping what was made", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValueOnce(["a", "b"]).mockResolvedValue(["a", "b"]);
    mockService.buildArticleGlossary.mockResolvedValueOnce(built(100, 40, { partialError: "hết hạn mức", partialErrorKind: "quota" }));

    const result = await runStudyDataJob({ deadline: later(), log: quiet });

    expect(mockService.buildArticleGlossary).toHaveBeenCalledTimes(1);
    expect(result.stoppedBy).toBe("quota");
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("stops for a wrong key, which needs a person", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValueOnce(["a"]);
    mockService.buildArticleGlossary.mockRejectedValueOnce(new AiGenerationError("sai key", "config"));
    expect((await runStudyDataJob({ deadline: later(), log: quiet })).stoppedBy).toBe("config");
  });

  it("moves on to the next article when one fails for another reason", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValueOnce(["bad", "good"]).mockResolvedValue(["bad"]);
    mockService.buildArticleGlossary
      .mockRejectedValueOnce(new AiGenerationError("quá tải", "unavailable"))
      .mockResolvedValueOnce(built());

    const result = await runStudyDataJob({ deadline: later(), log: quiet });

    expect(mockService.buildArticleGlossary).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ stoppedBy: "done", articlesLeft: 1 });
  });

  it("does not start work that cannot finish before the deadline", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValue(["a"]);
    const result = await runStudyDataJob({ deadline: Date.now() + 30_000, log: quiet });
    expect(mockService.buildArticleGlossary).not.toHaveBeenCalled();
    expect(result).toMatchObject({ stoppedBy: "time", articlesLeft: 1 });
  });

  it("stops the dictionary rounds when one writes nothing", async () => {
    mockService.fillMissingLexemes.mockResolvedValue({ created: 0, remaining: 50, partialError: "quá tải", partialErrorKind: "unavailable" });
    const result = await runStudyDataJob({ deadline: later(), log: quiet });
    expect(mockService.fillMissingLexemes).toHaveBeenCalledTimes(1);
    expect(result.stoppedBy).toBe("unavailable");
  });
});

describe("queueStudyData", () => {
  it("runs the job after the response, with the article first", async () => {
    mockService.findArticlesNeedingGlossary.mockResolvedValueOnce(["x", "article-1"]).mockResolvedValue([]);
    queueStudyData("article-1");

    expect(mockAfter).toHaveBeenCalledTimes(1);
    expect(mockService.buildArticleGlossary).not.toHaveBeenCalled();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await mockAfter.mock.calls[0][0]();
    info.mockRestore();
    expect(mockService.buildArticleGlossary.mock.calls[0][0]).toBe("article-1");
  });

  it("never breaks the admin action, even outside a request", () => {
    mockAfter.mockImplementationOnce(() => {
      throw new Error("`after` was called outside a request scope");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => queueStudyData("article-1")).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
