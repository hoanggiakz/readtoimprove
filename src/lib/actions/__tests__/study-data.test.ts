// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRequireAdmin, mockLogAudit, mockRateLimit, mockBuild, mockFill, mockStatus, mockRevalidate } = vi.hoisted(
  () => ({
    mockRequireAdmin: vi.fn(),
    mockLogAudit: vi.fn(),
    mockRateLimit: vi.fn(),
    mockBuild: vi.fn(),
    mockFill: vi.fn(),
    mockStatus: vi.fn(),
    mockRevalidate: vi.fn(),
  })
);

vi.mock("@/lib/security", () => ({ requireAdmin: mockRequireAdmin, logAudit: mockLogAudit }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));
vi.mock("@/lib/public-cache", () => ({ revalidatePublicContent: mockRevalidate }));
vi.mock("@/lib/glossary/service", () => ({
  buildArticleGlossary: mockBuild,
  fillMissingLexemes: mockFill,
  getStudyDataStatus: mockStatus,
}));

import { generateGlossaryAction, generateLexemesAction, getStudyDataStatusAction } from "@/lib/actions/study-data";
import { AiGenerationError } from "@/lib/ai/gemini";

const ID = "cmxx68kch000dl508xtx07fp8";

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAdmin.mockResolvedValue({ id: "admin-1" });
  mockRateLimit.mockResolvedValue({ success: true });
  mockBuild.mockResolvedValue({ words: 10, generated: 10, reused: 0, missing: 0, lemmas: 6 });
  mockFill.mockResolvedValue({ created: 6, remaining: 0 });
  mockStatus.mockResolvedValue({ hasGlossary: true });
});

describe("study data actions", () => {
  it("stop at the admin check before anything else", async () => {
    mockRequireAdmin.mockRejectedValue(new Error("NEXT_NOT_FOUND"));

    await expect(generateGlossaryAction(ID)).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(generateLexemesAction(ID)).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(getStudyDataStatusAction(ID)).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mockBuild).not.toHaveBeenCalled();
    expect(mockFill).not.toHaveBeenCalled();
    expect(mockStatus).not.toHaveBeenCalled();
  });

  it.each([["../x"], [""], [42], [{ id: ID }], ["a".repeat(41)]])("reject the article id %j", async (bad) => {
    expect(await generateGlossaryAction(bad)).toEqual({ success: false, error: "Mã bài viết không hợp lệ." });
    expect(await generateLexemesAction(bad)).toEqual({ success: false, error: "Mã bài viết không hợp lệ." });
    expect(await getStudyDataStatusAction(bad)).toEqual({ success: false, error: "Mã bài viết không hợp lệ." });
    expect(mockRateLimit).not.toHaveBeenCalled();
  });

  it("build the glossary, record it and refresh the public pages", async () => {
    const result = await generateGlossaryAction(ID, { force: true });

    expect(result.success).toBe(true);
    expect(mockRateLimit).toHaveBeenCalledWith("ai-glossary:admin-1", 30, 3600);
    expect(mockBuild).toHaveBeenCalledWith(ID, { force: true });
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "admin-1", action: "ARTICLE_GLOSSARY_GENERATED", entityId: ID })
    );
    expect(mockRevalidate).toHaveBeenCalled();
  });

  it("only force a rebuild when asked with true", async () => {
    await generateGlossaryAction(ID, { force: "yes" as unknown as boolean });
    expect(mockBuild).toHaveBeenCalledWith(ID, { force: false });
  });

  it("stop an admin who generates too much", async () => {
    mockRateLimit.mockResolvedValue({ success: false });

    expect((await generateGlossaryAction(ID)).success).toBe(false);
    expect((await generateLexemesAction(ID)).success).toBe(false);
    expect(mockBuild).not.toHaveBeenCalled();
    expect(mockFill).not.toHaveBeenCalled();
  });

  it("show Gemini's own message and hide other errors", async () => {
    mockBuild.mockRejectedValueOnce(new AiGenerationError("Gemini đang quá tải."));
    expect(await generateGlossaryAction(ID)).toEqual({ success: false, error: "Gemini đang quá tải." });

    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    mockBuild.mockRejectedValueOnce(new Error("connection string postgres://secret"));
    const result = await generateGlossaryAction(ID);
    quiet.mockRestore();
    expect(result).toEqual({ success: false, error: "Không tạo được bảng tra từ. Vui lòng thử lại." });
    expect(mockLogAudit).not.toHaveBeenCalled();
  });

  it("write dictionary entries a batch at a time and refresh only when something was added", async () => {
    const result = await generateLexemesAction(ID);
    expect(result).toEqual({ success: true, data: { created: 6, remaining: 0 } });
    expect(mockFill).toHaveBeenCalledWith(ID, 36);
    expect(mockRevalidate).toHaveBeenCalledTimes(1);

    mockFill.mockResolvedValue({ created: 0, remaining: 0 });
    await generateLexemesAction(ID);
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });
});
