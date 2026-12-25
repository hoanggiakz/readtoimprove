// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockAuth, mockFindSentence, mockClaim, mockRefund, mockScore, mockRateLimit } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockFindSentence: vi.fn(),
  mockClaim: vi.fn(),
  mockRefund: vi.fn(),
  mockScore: vi.fn(),
  mockRateLimit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));
vi.mock("@/lib/prisma", () => ({ prisma: { sentence: { findFirst: mockFindSentence } } }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));
vi.mock("@/lib/pronunciation-server", () => ({
  claimDailyUse: mockClaim,
  refundDailyUse: mockRefund,
  dailyUse: vi.fn().mockResolvedValue(3),
  scorePronunciation: mockScore,
}));

import { POST } from "@/app/api/pronunciation/route";
import { AiGenerationError } from "@/lib/ai/gemini";

const SENTENCE = "cmxx68kch000dl508xtx07fp8";

function request(audio: Blob | null, sentenceId = SENTENCE) {
  const form = new FormData();
  form.append("sentenceId", sentenceId);
  if (audio) form.append("audio", audio, "recording.wav");
  return new NextRequest("http://localhost/api/pronunciation", { method: "POST", body: form });
}

const wav = (bytes = 20_000) => new Blob([new Uint8Array(bytes)], { type: "audio/wav" });

describe("POST /api/pronunciation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "test-key";
    mockAuth.mockResolvedValue({ user: { id: "user-1" } });
    mockRateLimit.mockResolvedValue({ success: true });
    mockFindSentence.mockResolvedValue({ textEn: "The bank raised rates." });
    mockClaim.mockResolvedValue({ ok: true, used: 4 });
    mockRefund.mockResolvedValue(undefined);
    mockScore.mockResolvedValue({ score: 80, transcript: "", summaryVi: "", words: [], tipsVi: [] });
  });

  it("needs a signed-in learner", async () => {
    mockAuth.mockResolvedValue(null);
    const res = await POST(request(wav()));
    expect(res.status).toBe(401);
    expect(mockScore).not.toHaveBeenCalled();
  });

  it("refuses files that are not audio, and recordings too short or too long", async () => {
    expect((await POST(request(new Blob(["<html>"], { type: "text/html" })))).status).toBe(415);
    expect((await POST(request(wav(100)))).status).toBe(400);
    expect((await POST(request(wav(1_300_000)))).status).toBe(413);
    expect((await POST(request(null))).status).toBe(400);
    expect(mockClaim).not.toHaveBeenCalled();
  });

  it("only scores sentences of published articles", async () => {
    mockFindSentence.mockResolvedValue(null);
    const res = await POST(request(wav()));
    expect(res.status).toBe(404);
    const where = mockFindSentence.mock.calls[0][0].where;
    expect(where.id).toBe(SENTENCE);
    expect(where.article.status).toBe("PUBLISHED");
    expect(mockClaim).not.toHaveBeenCalled();
  });

  it("stops at the daily limit without calling the AI", async () => {
    mockClaim.mockResolvedValue({ ok: false, used: 30 });
    const res = await POST(request(wav()));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("DAILY_LIMIT");
    expect(mockScore).not.toHaveBeenCalled();
  });

  it("scores the sentence text from the database and reports the uses", async () => {
    const res = await POST(request(wav()));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toMatchObject({ assessment: { score: 80 }, used: 4, limit: 30 });
    expect(mockScore.mock.calls[0][0]).toBe("The bank raised rates.");
    expect(mockScore.mock.calls[0][1].mimeType).toBe("audio/wav");
    expect(mockClaim).toHaveBeenCalledWith("user-1", "pronunciation", 30);
  });

  it("gives the use back when the AI fails, without showing admin details", async () => {
    mockScore.mockRejectedValue(new AiGenerationError("GEMINI_API_KEY hoặc tên mô hình sai", "config"));
    const res = await POST(request(wav()));
    expect(res.status).toBe(503);
    expect((await res.json()).message).not.toContain("GEMINI_API_KEY");
    expect(mockRefund).toHaveBeenCalledWith("user-1", "pronunciation");
  });
});
