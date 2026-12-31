// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockAuth, mockRateLimit, mockRecord, mockTouch } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockRateLimit: vi.fn(),
  mockRecord: vi.fn(),
  mockTouch: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mockRateLimit }));
vi.mock("@/lib/activity/server", () => ({ recordActivity: mockRecord, touchLastActive: mockTouch }));

import { POST } from "@/app/api/me/activity/route";

const URL = "http://localhost/api/me/activity";
const GOOD = { reading: [{ articleId: "cmxx68kch000dl508xtx07fp8", seconds: 42 }], counts: { wordLookups: 2 } };

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new NextRequest(URL, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
}

describe("POST /api/me/activity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.mockResolvedValue({ user: { id: "u1", role: "USER" } });
    mockRateLimit.mockResolvedValue({ success: true });
    mockRecord.mockResolvedValue(42);
    mockTouch.mockResolvedValue(undefined);
  });

  it("adds the report to the signed-in user's day and notes the visit", async () => {
    const res = await post(GOOD, { origin: "http://localhost" });
    expect(res.status).toBe(204);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mockRateLimit).toHaveBeenCalledWith("activity:u1", 300, 3600);
    expect(mockRecord).toHaveBeenCalledWith("u1", GOOD);
    expect(mockTouch).toHaveBeenCalledWith("u1");
  });

  it("refuses reports sent from another site", async () => {
    const res = await post(GOOD, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("accepts only JSON, so a plain form post cannot report", async () => {
    const res = await post("reading=1", { "content-type": "application/x-www-form-urlencoded" });
    expect(res.status).toBe(415);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("accepts a beacon's text/plain body from this site", async () => {
    const res = await post(GOOD, { "content-type": "text/plain;charset=UTF-8", origin: "http://localhost" });
    expect(res.status).toBe(204);
    expect(mockRecord).toHaveBeenCalledWith("u1", GOOD);
  });

  it("refuses text/plain without this site's Origin, as a form on another site could send it", async () => {
    expect((await post(GOOD, { "content-type": "text/plain" })).status).toBe(415);
    expect((await post(GOOD, { "content-type": "text/plain", origin: "https://evil.example" })).status).toBe(403);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    mockAuth.mockResolvedValue(null);
    expect((await post(GOOD)).status).toBe(401);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("rejects bodies over 8 KB", async () => {
    const res = await post(JSON.stringify({ pad: "x".repeat(9000) }));
    expect(res.status).toBe(413);
  });

  it("rejects broken JSON and reports outside the limits", async () => {
    expect((await post("{nope")).status).toBe(400);
    expect((await post({ reading: [], counts: { dictationChecks: 1, dictationCorrect: 2 } })).status).toBe(400);
    expect((await post({ reading: [], counts: { quizAnswers: 1, quizCorrect: 2 } })).status).toBe(400);
    expect((await post({ reading: [{ articleId: "cmxx68kch000dl508xtx07fp8", seconds: 901 }] })).status).toBe(400);
    expect((await post({ counts: { viewsCount: 5 } })).status).toBe(400);
    expect((await post({ reading: [{ articleId: "../etc/passwd", seconds: 5 }] })).status).toBe(400);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("stops at the hourly limit", async () => {
    mockRateLimit.mockResolvedValue({ success: false });
    expect((await post(GOOD)).status).toBe(429);
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("answers 500 when saving fails, so the browser keeps the report", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockRecord.mockRejectedValue(new Error("db down"));
    expect((await post(GOOD)).status).toBe(500);
    spy.mockRestore();
  });
});
