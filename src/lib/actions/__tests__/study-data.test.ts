// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRequireAdmin, mockLogAudit, mockRateLimit, mockBuild, mockFill, mockStatus, mockRevalidate, mockQueue, mockLesson, mockQuiz, mockAudio } = vi.hoisted(
  () => ({
    mockRequireAdmin: vi.fn(),
    mockLogAudit: vi.fn(),
    mockRateLimit: vi.fn(),
    mockBuild: vi.fn(),
    mockFill: vi.fn(),
    mockStatus: vi.fn(),
    mockRevalidate: vi.fn(),
    mockQueue: {
      enabled: vi.fn(() => false),
      status: vi.fn(),
      glossary: vi.fn(),
      lexemes: vi.fn(),
      lesson: vi.fn(),
      quiz: vi.fn(),
    },
    mockLesson: { build: vi.fn(), status: vi.fn() },
    mockQuiz: { build: vi.fn(), status: vi.fn() },
    mockAudio: { enabled: vi.fn(() => false), status: vi.fn(), enqueue: vi.fn() },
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
vi.mock("@/lib/ai-jobs/auth", () => ({ isWorkerQueueEnabled: mockQueue.enabled }));
vi.mock("@/lib/ai-jobs/queue", () => ({
  articleQueueStatus: mockQueue.status,
  enqueueGlossaryJob: mockQueue.glossary,
  enqueueLexemeJobs: mockQueue.lexemes,
  enqueueLessonJob: mockQueue.lesson,
  enqueueQuizJob: mockQueue.quiz,
}));
vi.mock("@/lib/lesson/service", () => ({ buildArticleLesson: mockLesson.build, getLessonStatus: mockLesson.status }));
vi.mock("@/lib/quiz/service", () => ({ buildArticleQuiz: mockQuiz.build, getQuizStatus: mockQuiz.status }));
vi.mock("@/lib/audio/auth", () => ({ isAudioQueueEnabled: mockAudio.enabled }));
vi.mock("@/lib/audio/queue", () => ({ articleAudioStatus: mockAudio.status, enqueueAudio: mockAudio.enqueue }));

import {
  generateGlossaryAction,
  generateLessonAction,
  generateLexemesAction,
  generateQuizAction,
  getStudyDataStatusAction,
  queueAudioAction,
  queueGlossaryAction,
  queueLessonAction,
  queueLexemesAction,
  queueQuizAction,
} from "@/lib/actions/study-data";
import { AiGenerationError } from "@/lib/ai/gemini";

const ID = "cmxx68kch000dl508xtx07fp8";

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAdmin.mockResolvedValue({ id: "admin-1" });
  mockRateLimit.mockResolvedValue({ success: true });
  mockBuild.mockResolvedValue({ words: 10, generated: 10, reused: 0, missing: 0, lemmas: 6 });
  mockFill.mockResolvedValue({ created: 6, remaining: 0 });
  mockStatus.mockResolvedValue({ hasGlossary: true });
  mockLesson.status.mockResolvedValue(LESSON);
  mockQuiz.status.mockResolvedValue(QUIZ);
});

const LESSON = { hasLesson: false, stale: false, grammar: 0, phrases: 0, updatedAt: null };
const QUIZ = { hasQuiz: true, stale: false, questions: 5, updatedAt: "2026-12-31T00:00:00.000Z" };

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

describe("study data through Muse's queue", () => {
  beforeEach(() => {
    mockQueue.enabled.mockReturnValue(true);
    mockQueue.status.mockResolvedValue({ glossaryJobs: 1, glossaryClaimed: false, lexemeJobs: 2 });
    mockQueue.glossary.mockResolvedValue({ status: "queued", words: 245 });
    mockQueue.lexemes.mockResolvedValue({ lemmas: 30, jobs: 3 });
  });

  it("add the queued jobs to the status, and nothing when the queue is off", async () => {
    expect(await getStudyDataStatusAction(ID)).toEqual({
      success: true,
      data: { hasGlossary: true, lesson: LESSON, quiz: QUIZ, queue: { glossaryJobs: 1, glossaryClaimed: false, lexemeJobs: 2 }, audio: null },
    });
    mockQueue.enabled.mockReturnValue(false);
    mockQueue.status.mockClear();
    expect(await getStudyDataStatusAction(ID)).toEqual({
      success: true,
      data: { hasGlossary: true, lesson: LESSON, quiz: QUIZ, queue: null, audio: null },
    });
    expect(mockQueue.status).not.toHaveBeenCalled();
  });

  it("queue the glossary instead of calling the AI, and record it", async () => {
    const result = await queueGlossaryAction(ID, { force: true });
    expect(result.success).toBe(true);
    expect(result.data?.message).toContain("245 từ");
    expect(mockQueue.glossary).toHaveBeenCalledWith(ID, { force: true });
    expect(mockBuild).not.toHaveBeenCalled();
    expect(mockRateLimit).toHaveBeenCalledWith("ai-queue:admin-1", 60, 3600);
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ARTICLE_GLOSSARY_QUEUED", entityId: ID, details: { words: 245, force: true } })
    );
  });

  it("explain a glossary that is already queued or already complete", async () => {
    mockQueue.glossary.mockResolvedValueOnce({ status: "already_queued" });
    expect((await queueGlossaryAction(ID)).error).toContain("đang chờ Muse");
    mockQueue.glossary.mockResolvedValueOnce({ status: "up_to_date" });
    expect((await queueGlossaryAction(ID)).data?.message).toContain("đã có nghĩa");
    mockQueue.glossary.mockResolvedValueOnce({ status: "not_found" });
    expect((await queueGlossaryAction(ID)).error).toBe("Không tìm thấy bài viết.");
    expect(mockLogAudit).not.toHaveBeenCalled();
  });

  it("queue the dictionary entries and say when there is nothing to queue", async () => {
    expect((await queueLexemesAction(ID)).data?.message).toContain("30 từ (3 job)");
    expect(mockFill).not.toHaveBeenCalled();
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "LEXEMES_QUEUED" }));

    mockQueue.lexemes.mockResolvedValueOnce({ lemmas: 0, jobs: 0 });
    expect((await queueLexemesAction(ID)).data?.message).toContain("đã nằm trong hàng đợi");
  });

  it("refuse when the queue is off, the id is bad or the admin asks too often", async () => {
    mockQueue.enabled.mockReturnValue(false);
    expect((await queueGlossaryAction(ID)).error).toContain("chưa bật");
    expect((await queueLexemesAction(ID)).error).toContain("chưa bật");
    mockQueue.enabled.mockReturnValue(true);
    expect(await queueGlossaryAction("../x")).toEqual({ success: false, error: "Mã bài viết không hợp lệ." });
    mockRateLimit.mockResolvedValue({ success: false });
    expect((await queueLexemesAction(ID)).success).toBe(false);
    expect(mockQueue.glossary).not.toHaveBeenCalled();
    expect(mockQueue.lexemes).not.toHaveBeenCalled();
  });

  it("stop at the admin check", async () => {
    mockRequireAdmin.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(queueGlossaryAction(ID)).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(queueLexemesAction(ID)).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("lesson actions", () => {
  it("make the lesson now, record it and refresh the public pages", async () => {
    mockLesson.build.mockResolvedValue({ status: "saved", grammar: 2, phrases: 5, dropped: ["x"] });
    const result = await generateLessonAction(ID);
    expect(result).toEqual({ success: true, data: { message: "Đã lưu 2 điểm ngữ pháp và 5 cụm từ. Bỏ 1 mục không khớp với bài." } });
    expect(mockRateLimit).toHaveBeenCalledWith("ai-lesson:admin-1", 30, 3600);
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "ARTICLE_LESSON_GENERATED", entityId: ID }));
    expect(mockRevalidate).toHaveBeenCalled();
  });

  it("say so when the AI quoted nothing from the article, or it failed", async () => {
    mockLesson.build.mockResolvedValue({ status: "invalid", message: "x", dropped: [] });
    expect((await generateLessonAction(ID)).success).toBe(false);
    mockLesson.build.mockRejectedValue(new AiGenerationError("Gemini đang quá tải.", "unavailable"));
    expect(await generateLessonAction(ID)).toEqual({ success: false, error: "Gemini đang quá tải." });
    expect(mockLogAudit).not.toHaveBeenCalled();
  });

  it("queue the lesson for Muse only when the queue is on, once at a time", async () => {
    mockQueue.enabled.mockReturnValue(false);
    expect((await queueLessonAction(ID)).success).toBe(false);
    mockQueue.enabled.mockReturnValue(true);
    mockQueue.lesson.mockResolvedValue({ status: "queued" });
    expect((await queueLessonAction(ID)).success).toBe(true);
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "ARTICLE_LESSON_QUEUED" }));
    mockQueue.lesson.mockResolvedValue({ status: "already_queued" });
    expect((await queueLessonAction(ID)).success).toBe(false);
  });
});

describe("quiz actions", () => {
  it("stop at the admin check", async () => {
    mockRequireAdmin.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(generateQuizAction(ID)).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(queueQuizAction(ID)).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mockQuiz.build).not.toHaveBeenCalled();
  });

  it("refuse an id that is not an article id", async () => {
    expect(await generateQuizAction("../x")).toEqual({ success: false, error: "Mã bài viết không hợp lệ." });
    expect(mockQuiz.build).not.toHaveBeenCalled();
  });

  it("make the quiz now, record it and refresh the public pages", async () => {
    mockQuiz.build.mockResolvedValue({ status: "saved", questions: 4, dropped: ["Question 5: x."] });
    const result = await generateQuizAction(ID);
    expect(result).toEqual({ success: true, data: { message: "Đã lưu 4 câu hỏi đọc hiểu. Bỏ 1 câu không hợp lệ." } });
    expect(mockRateLimit).toHaveBeenCalledWith("ai-quiz:admin-1", 30, 3600);
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ARTICLE_QUIZ_GENERATED", entityId: ID, details: { questions: 4, dropped: 1 } })
    );
    expect(mockRevalidate).toHaveBeenCalled();
  });

  it("say so when too few questions hold up, the AI failed, or the hourly limit is reached", async () => {
    mockQuiz.build.mockResolvedValue({ status: "invalid", message: "x", dropped: [] });
    expect((await generateQuizAction(ID)).error).toContain("chưa đủ 3 câu");
    mockQuiz.build.mockRejectedValue(new AiGenerationError("Gemini đang quá tải.", "unavailable"));
    expect(await generateQuizAction(ID)).toEqual({ success: false, error: "Gemini đang quá tải." });
    mockRateLimit.mockResolvedValue({ success: false });
    expect((await generateQuizAction(ID)).error).toContain("quá nhiều");
    expect(mockLogAudit).not.toHaveBeenCalled();
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it("queue the quiz for Muse only when the queue is on, once at a time", async () => {
    mockQueue.enabled.mockReturnValue(false);
    expect((await queueQuizAction(ID)).success).toBe(false);
    expect(mockQueue.quiz).not.toHaveBeenCalled();
    mockQueue.enabled.mockReturnValue(true);
    mockQueue.quiz.mockResolvedValue({ status: "queued" });
    expect((await queueQuizAction(ID)).success).toBe(true);
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "ARTICLE_QUIZ_QUEUED", entityId: ID }));
    mockQueue.quiz.mockResolvedValue({ status: "already_queued" });
    expect((await queueQuizAction(ID)).error).toContain("đang chờ Muse");
    mockQueue.quiz.mockResolvedValue({ status: "not_found" });
    expect((await queueQuizAction(ID)).error).toContain("Không tìm thấy");
  });
});

describe("audio actions", () => {
  const AUDIO = { state: "none", duration: null, url: null, job: null, failed: null };

  beforeEach(() => {
    mockAudio.enabled.mockReturnValue(true);
    mockAudio.status.mockResolvedValue(AUDIO);
    mockAudio.enqueue.mockResolvedValue({ status: "queued", contentHash: "a".repeat(64) });
  });

  it("add the audio to the status only while the audio queue is on", async () => {
    expect((await getStudyDataStatusAction(ID)).data?.audio).toEqual(AUDIO);
    mockAudio.enabled.mockReturnValue(false);
    mockAudio.status.mockClear();
    expect((await getStudyDataStatusAction(ID)).data?.audio).toBeNull();
    expect(mockAudio.status).not.toHaveBeenCalled();
  });

  it("queue an article, drafts included, and record it", async () => {
    const result = await queueAudioAction(ID);
    expect(result.success).toBe(true);
    // No publishedOnly: an admin may make audio for a draft.
    expect(mockAudio.enqueue).toHaveBeenCalledWith(ID);
    expect(mockRateLimit).toHaveBeenCalledWith("audio-queue:admin-1", 30, 3600);
    expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "ARTICLE_AUDIO_QUEUED", entityId: ID }));
  });

  it("explain audio that is already queued, up to date, or has nothing to read", async () => {
    mockAudio.enqueue.mockResolvedValueOnce({ status: "already_queued" });
    expect((await queueAudioAction(ID)).error).toContain("đã nằm trong hàng đợi");
    mockAudio.enqueue.mockResolvedValueOnce({ status: "up_to_date" });
    expect((await queueAudioAction(ID)).data?.message).toContain("đã khớp");
    mockAudio.enqueue.mockResolvedValueOnce({ status: "empty" });
    expect((await queueAudioAction(ID)).error).toContain("chưa có câu");
    mockAudio.enqueue.mockResolvedValueOnce({ status: "not_found" });
    expect((await queueAudioAction(ID)).error).toBe("Không tìm thấy bài viết.");
    expect(mockLogAudit).not.toHaveBeenCalled();
  });

  it("refuse when the audio queue is off, the id is bad or the admin asks too often", async () => {
    mockAudio.enabled.mockReturnValue(false);
    expect((await queueAudioAction(ID)).error).toContain("AUDIO_WORKER_SECRET");
    mockAudio.enabled.mockReturnValue(true);
    expect((await queueAudioAction("../x")).error).toBe("Mã bài viết không hợp lệ.");
    mockRateLimit.mockResolvedValueOnce({ success: false });
    expect((await queueAudioAction(ID)).error).toContain("quá nhiều");
    expect(mockAudio.enqueue).not.toHaveBeenCalled();
  });
});
